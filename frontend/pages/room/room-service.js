const DIAGNOSTIC_EVENTS = new Set([
    'socket_opened',
    'join_sent',
    'room_joined',
    'socket_error',
    'socket_closed',
    'reconnect_scheduled',
    'reconnect_started',
    'join_timeout',
    'ice_connection_state',
    'peer_connection_state',
    'signaling_state',
    'candidate_pair',
    'remote_video_track_state',
    'video_playback_state',
    'video_rtp_stats',
    'video_rtp_stats_error',
    'offer_error',
    'answer_error',
    'candidate_error',
    'candidate_send_error',
    'track_setup_error',
    'track_stop_error',
    'capture_error',
    'message_error',
    'media_error'
]);

class RoomService {
    constructor(handlers) {
        this.handlers = handlers;
        this.socket = null;
        this.roomConfig = null;
        this.intentionalDisconnect = false;
        this.hasConnectionError = false;
        this.hasJoinedBefore = false;
        this.isJoined = false;
        this.reconnectAttempt = 0;
        this.reconnectTimer = null;
        this.joinTimeout = null;
        this.pendingDiagnostics = [];
    }

    connect({ url, password }) {
        this.roomConfig = { url, password };
        this.intentionalDisconnect = false;
        this.hasConnectionError = false;
        this.openSocket();
    }

    openSocket() {
        if (this.intentionalDisconnect || this.hasConnectionError || !this.roomConfig) return;

        if (this.socket) {
            const previousSocket = this.socket;
            this.socket = null;
            if (previousSocket.readyState < WebSocket.CLOSING) {
                previousSocket.close();
            }
        }

        let socket;
        try {
            socket = new WebSocket(this.roomConfig.url);
        } catch (error) {
            this.reportConnectionError('URL do servidor inválida.');
            return;
        }
        this.socket = socket;

        socket.onopen = () => {
            if (!this.isCurrentSocket(socket) || this.intentionalDisconnect) return;
            this.recordDiagnostic('socket_opened', 'open');
            try {
                socket.send(JSON.stringify({
                    type: 'JOIN',
                    roomPassword: this.roomConfig.password
                }));
                this.recordDiagnostic('join_sent');
                this.joinTimeout = setTimeout(() => {
                    if (this.isCurrentSocket(socket) && !this.isJoined) {
                        this.recordDiagnostic('join_timeout', 'timeout');
                        this.scheduleReconnect('timeout');
                        socket.close();
                    }
                }, 20_000);
                this.joinTimeout?.unref?.();
            } catch (error) {
                this.scheduleReconnect('send_error');
            }
        };

        socket.onmessage = async (event) => {
            if (!this.isCurrentSocket(socket)) return;
            try {
                await this.handleMessage(JSON.parse(event.data));
            } catch (error) {
                this.recordDiagnostic('message_error', error?.name || 'Error');
                this.handlers.onMessageError(error);
            }
        };

        socket.onerror = () => {
            if (!this.isCurrentSocket(socket) || this.intentionalDisconnect) return;
            this.recordDiagnostic('socket_error', 'error');
            this.scheduleReconnect('error');
        };

        socket.onclose = () => {
            if (!this.isCurrentSocket(socket)) return;
            this.socket = null;
            this.isJoined = false;
            this.clearJoinTimeout();
            if (this.intentionalDisconnect) return;
            this.recordDiagnostic('socket_closed', 'closed');
            this.scheduleReconnect('closed');
        };
    }

    sendSignal(type, targetId, payload) {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.isJoined) {
            throw new Error('A conexão com o servidor de sinalização não está aberta.');
        }
        this.socket.send(JSON.stringify({ type, targetId, payload }));
    }

    reportDiagnostic(event, state, peerId) {
        this.recordDiagnostic(event, state, this.reconnectAttempt, peerId);
    }

    disconnect() {
        this.intentionalDisconnect = true;
        this.isJoined = false;
        this.roomConfig = null;
        this.clearReconnectTimer();
        this.clearJoinTimeout();
        if (this.socket && this.socket.readyState < WebSocket.CLOSING) {
            this.socket.close();
        }
        this.socket = null;
    }

    async handleMessage(data) {
        switch (data.type) {
            case 'ROOM_JOINED': {
                this.clearJoinTimeout();
                this.isJoined = true;
                this.hasConnectionError = false;
                const reconnectAttempt = this.reconnectAttempt;
                const reconnected = this.hasJoinedBefore;
                this.hasJoinedBefore = true;
                this.reconnectAttempt = 0;
                this.clearReconnectTimer();
                await this.handlers.onJoined(data, reconnected);
                this.flushDiagnostics();
                this.recordDiagnostic('room_joined', 'connected', reconnectAttempt);
                break;
            }
            case 'ERROR':
                this.reportConnectionError(data.payload || 'Erro ao entrar na sala.');
                this.disconnect();
                break;
            case 'PEER_JOINED':
                this.handlers.onPeerJoined(data.senderId);
                break;
            case 'PEER_LEFT':
                this.handlers.onPeerLeft(data.senderId);
                break;
            case 'OFFER':
                await this.handlers.onOffer(data.senderId, JSON.parse(data.payload));
                break;
            case 'ANSWER':
                await this.handlers.onAnswer(data.senderId, JSON.parse(data.payload));
                break;
            case 'CANDIDATE':
                await this.handlers.onCandidate(data.senderId, JSON.parse(data.payload));
                break;
        }
    }

    reportConnectionError(message) {
        if (this.hasConnectionError) return;
        this.hasConnectionError = true;
        this.clearReconnectTimer();
        this.clearJoinTimeout();
        this.handlers.onConnectionError(message);
    }

    scheduleReconnect(reason) {
        if (this.intentionalDisconnect || this.hasConnectionError || this.reconnectTimer) return;

        this.isJoined = false;
        this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 1000);
        const baseDelay = Math.min(1000 * (2 ** Math.min(this.reconnectAttempt - 1, 5)), 30_000);
        const delay = Math.min(30_000, Math.round(baseDelay * (0.8 + Math.random() * 0.4)));
        this.recordDiagnostic('reconnect_scheduled', reason);
        this.handlers.onReconnecting(this.reconnectAttempt, delay, this.hasJoinedBefore);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.recordDiagnostic('reconnect_started', 'connecting');
            this.openSocket();
        }, delay);
    }

    recordDiagnostic(event, state, attempt = this.reconnectAttempt, peerId) {
        if (!DIAGNOSTIC_EVENTS.has(event)) return;
        const diagnostic = {
            type: 'DIAGNOSTIC',
            event,
            attempt,
            ...(typeof state === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(state) ? { state } : {}),
            ...(typeof peerId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(peerId)
                ? { peerId }
                : {})
        };

        if (!this.isJoined || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
            this.pendingDiagnostics.push(diagnostic);
            if (this.pendingDiagnostics.length > 50) this.pendingDiagnostics.shift();
            return;
        }

        try {
            this.socket.send(JSON.stringify(diagnostic));
        } catch (error) {
            this.pendingDiagnostics.push(diagnostic);
            if (this.pendingDiagnostics.length > 50) this.pendingDiagnostics.shift();
        }
    }

    flushDiagnostics() {
        while (this.pendingDiagnostics.length > 0
            && this.socket
            && this.socket.readyState === WebSocket.OPEN
            && this.isJoined) {
            const diagnostic = this.pendingDiagnostics.shift();
            try {
                this.socket.send(JSON.stringify(diagnostic));
            } catch (error) {
                this.pendingDiagnostics.unshift(diagnostic);
                return;
            }
        }
    }

    clearReconnectTimer() {
        if (!this.reconnectTimer) return;
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
    }

    clearJoinTimeout() {
        if (!this.joinTimeout) return;
        clearTimeout(this.joinTimeout);
        this.joinTimeout = null;
    }

    isCurrentSocket(socket) {
        return this.socket === socket;
    }
}

window.RoomService = RoomService;
