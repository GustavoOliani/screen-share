let myId;
let hasConnectionError = false;
let isReconnecting = false;
let mainVideoId;
const participantIds = new Set();
const peerVideoCodecs = new Map();
const connectionStatus = document.getElementById('connection-status');
const mainVideoContainer = document.getElementById('main-video-container');
const thumbnailStrip = document.getElementById('thumbnail-strip');
const participantsHeading = document.getElementById('participants-heading');
const placeholder = document.getElementById('placeholder-card');
const shareButton = document.getElementById('share-btn');
const playbackButton = document.getElementById('play-video-btn');
const fullscreenButton = document.getElementById('fullscreen-btn');
const fullscreenIcon = document.getElementById('fullscreen-icon');
const resolutionSelect = document.getElementById('resolution-select');
const frameRateSelect = document.getElementById('frame-rate-select');
const audioEnabledCheckbox = document.getElementById('audio-enabled');
const bitrateSelect = document.getElementById('bitrate-select');
const codecStatus = document.getElementById('codec-status');
const localScreenId = '__local-screen__';
const blockedPlaybackIds = new Set();
const mediaService = new window.WebRtcService({
    sendSignal: (...args) => roomService.sendSignal(...args),
    iceServers: window.SCREEN_SHARE_CONFIG?.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }],
    handlers: {
        onRemoteStream: addVideoTile,
        onRemoteStreamEnded: removeVideoTile,
        onLocalScreenShareStarted: (stream) => {
            shareButton.innerText = 'Parar Compartilhamento';
            shareButton.className = 'btn-danger';
            resolutionSelect.disabled = true;
            frameRateSelect.disabled = true;
            audioEnabledCheckbox.disabled = true;
            bitrateSelect.disabled = true;
            addVideoTile(localScreenId, stream);
        },
        onLocalScreenShareEnded: () => {
            shareButton.innerText = 'Compartilhar Tela';
            shareButton.className = 'btn-success';
            resolutionSelect.disabled = false;
            frameRateSelect.disabled = false;
            audioEnabledCheckbox.disabled = false;
            bitrateSelect.disabled = false;
            removeVideoTile(localScreenId);
        },
        onIceConnectionState: handleIceConnectionState,
        onDiagnostic: (...args) => roomService.reportDiagnostic(...args),
        onVideoCodec: updatePeerVideoCodec,
        onError: reportMediaError
    }
});
const roomService = new window.RoomService({
    onJoined: handleRoomJoined,
    onPeerJoined: handlePeerJoined,
    onPeerLeft: removePeer,
    onOffer: (peerId, offer) => mediaService.handleOffer(peerId, offer),
    onAnswer: (peerId, answer) => mediaService.handleAnswer(peerId, answer),
    onCandidate: (peerId, candidate) => mediaService.handleCandidate(peerId, candidate),
    onConnectionError: showConnectionError,
    onReconnecting: showReconnecting,
    onMessageError: (error) => reportMediaError(
        'Não foi possível processar uma mensagem de sinalização.',
        error)
});

function connect() {
    let roomConfig;
    try {
        roomConfig = JSON.parse(sessionStorage.getItem('screenShareConfig'));
    } catch (error) {
        showConnectionError('Não foi possível recuperar os dados de acesso.');
        return;
    }

    if (!roomConfig || !roomConfig.url || !roomConfig.password) {
        window.location.replace('index.html');
        return;
    }

    roomService.connect(roomConfig);
}

function showConnectionError(message) {
    hasConnectionError = true;
    isReconnecting = false;
    connectionStatus.innerText = message;
    connectionStatus.classList.remove('connection-status-connected');
    connectionStatus.classList.add('connection-status-error');
    shareButton.disabled = true;
}

function showReconnecting(attempt, delayMs, hasConnectedBefore) {
    isReconnecting = true;
    connectionStatus.innerText = `${hasConnectedBefore ? 'Reconectando' : 'Conectando'}... `
        + `tentativa ${attempt} (nova tentativa em ${Math.ceil(delayMs / 1000)} s)`;
    connectionStatus.classList.remove('connection-status-connected', 'connection-status-error');
}

function handleRoomJoined(data, reconnected) {
    if (reconnected) {
        const previousPeerIds = [...participantIds].filter(id => id !== myId);
        mediaService.removeAllPeers();
        for (const peerId of previousPeerIds) {
            removeVideoTile(peerId);
        }
        participantIds.clear();
    }

    myId = data.senderId;
    mediaService.setLocalParticipantId(myId);
    document.getElementById('user-id-display').innerText = `Seu ID: ${myId.slice(0, 8)}`;
    hasConnectionError = false;
    isReconnecting = false;
    connectionStatus.innerText = 'Conectado';
    connectionStatus.classList.remove('connection-status-error');
    connectionStatus.classList.add('connection-status-connected');
    shareButton.disabled = false;

    participantIds.add(myId);
    for (const peer of data.peers || []) {
        const peerId = typeof peer === 'string' ? peer : peer.id;
        if (!peerId) continue;
        participantIds.add(peerId);
        mediaService.addPeer(peerId);
    }
    updateParticipantList();
}

function handlePeerJoined(peerId) {
    participantIds.add(peerId);
    updateParticipantList();
    console.log('Novo peer conectado:', peerId);
    mediaService.addPeer(peerId);
}

function reportMediaError(message, error) {
    console.error(message, error);
    if (isReconnecting) return;
    connectionStatus.innerText = message;
    connectionStatus.classList.remove('connection-status-connected');
    connectionStatus.classList.add('connection-status-error');
}

function handleIceConnectionState(peerId, state) {
    if (state === 'failed') {
        reportMediaError(`Não foi possível conectar o vídeo com ${peerId.slice(0, 8)}.`, null);
    } else if (!hasConnectionError && !isReconnecting) {
        connectionStatus.innerText = 'Conectado';
        connectionStatus.classList.remove('connection-status-error');
        connectionStatus.classList.add('connection-status-connected');
    }
}

function updatePeerVideoCodec(peerId, codec) {
    if (codec) {
        peerVideoCodecs.set(peerId, codec);
    } else {
        peerVideoCodecs.delete(peerId);
    }

    if (peerVideoCodecs.size === 0) {
        codecStatus.innerText = 'Codec: aguardando conexão de vídeo';
        return;
    }

    const distinctCodecs = new Set(peerVideoCodecs.values());
    codecStatus.innerText = distinctCodecs.size === 1
        ? `Codec em uso: ${distinctCodecs.values().next().value}`
        : `Codecs em uso: ${[...peerVideoCodecs.entries()]
            .map(([id, name]) => `${id.slice(0, 8)}: ${name}`)
            .join(', ')}`;
}

function addVideoTile(id, stream) {
    let card = document.getElementById(`card-${id}`);
    if (card) {
        const video = card.querySelector('video');
        video.srcObject = stream;
        if (id !== localScreenId) {
            attemptRemoteVideoPlayback(id, video);
        }
        return;
    }

    const isLocalScreen = id === localScreenId;
    const displayName = isLocalScreen
        ? 'Sua tela'
        : `Participante ${id.slice(0, 8)} (Compartilhamento de tela)`;

    card = document.createElement('article');
    card.className = 'video-tile';
    card.id = `card-${id}`;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Exibir em tela principal: ${displayName}`);
    card.tabIndex = 0;
    card.addEventListener('click', () => setMainVideo(id));
    card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setMainVideo(id);
        }
    });

    const header = document.createElement('header');
    header.innerText = displayName;

    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = isLocalScreen;
    video.srcObject = stream;
    video.addEventListener('webkitbeginfullscreen', updateFullscreenButton);
    video.addEventListener('webkitendfullscreen', updateFullscreenButton);
    if (!isLocalScreen) {
        let lastPlaybackState;
        const reportPlaybackState = state => {
            if (state === lastPlaybackState) return;
            lastPlaybackState = state;
            roomService.reportDiagnostic('video_playback_state', state, id);
        };
        for (const state of ['loadedmetadata', 'playing', 'waiting', 'stalled', 'error']) {
            video.addEventListener(state, () => {
                reportPlaybackState(state);
                if (state === 'playing') {
                    blockedPlaybackIds.delete(id);
                    updatePlaybackButton();
                }
            });
        }
    }

    card.appendChild(header);
    card.appendChild(video);

    if (!mainVideoId) {
        mainVideoId = id;
        card.classList.add('is-main');
        mainVideoContainer.appendChild(card);
        placeholder.hidden = true;
        updateFullscreenButton();
    } else {
        card.classList.add('is-thumbnail');
        thumbnailStrip.appendChild(card);
    }
    if (!isLocalScreen) {
        attemptRemoteVideoPlayback(id, video);
    }
}

function attemptRemoteVideoPlayback(id, video) {
    let playback;
    try {
        playback = video.play();
    } catch (error) {
        handleRemoteVideoPlaybackError(id, video, error);
        return;
    }
    playback?.catch(error => handleRemoteVideoPlaybackError(id, video, error));
}

function handleRemoteVideoPlaybackError(id, video, error) {
    if (error?.name === 'AbortError' || !video.isConnected || !video.paused) return;
    if (error?.name === 'NotAllowedError') {
        blockedPlaybackIds.add(id);
        updatePlaybackButton();
        roomService.reportDiagnostic('video_playback_state', 'autoplay_blocked', id);
        return;
    }
    console.warn(`Não foi possível iniciar a transmissão de ${id}.`, error);
    roomService.reportDiagnostic('video_playback_state', 'play_failed', id);
}

function setMainVideo(id) {
    if (id === mainVideoId) return;

    const selectedCard = document.getElementById(`card-${id}`);
    if (!selectedCard) return;

    const currentMainCard = mainVideoId
        ? document.getElementById(`card-${mainVideoId}`)
        : null;
    if (currentMainCard) {
        currentMainCard.classList.remove('is-main');
        currentMainCard.classList.add('is-thumbnail');
        thumbnailStrip.appendChild(currentMainCard);
    }

    selectedCard.classList.remove('is-thumbnail');
    selectedCard.classList.add('is-main');
    mainVideoContainer.appendChild(selectedCard);
    mainVideoId = id;
    placeholder.hidden = true;
    updateFullscreenButton();
}

function removeVideoTile(id) {
    const card = document.getElementById(`card-${id}`);
    if (!card) return;

    const wasMainVideo = mainVideoId === id;
    blockedPlaybackIds.delete(id);
    card.remove();

    if (wasMainVideo) {
        mainVideoId = undefined;
        const nextThumbnail = thumbnailStrip.firstElementChild;
        if (nextThumbnail) {
            setMainVideo(nextThumbnail.id.substring('card-'.length));
        } else {
            updateFullscreenButton();
        }
    }
    updatePlaybackButton();
    checkPlaceholder();
}

function removePeer(peerId) {
    mediaService.removePeer(peerId);
    participantIds.delete(peerId);
    updateParticipantList();
    removeVideoTile(peerId);
}

function updateParticipantList() {
    participantsHeading.innerText = `Na sala (${participantIds.size})`;
}

function checkPlaceholder() {
    placeholder.hidden = Boolean(mainVideoId);
}

function getMainVideo() {
    return mainVideoId
        ? document.getElementById(`card-${mainVideoId}`)?.querySelector('video') || null
        : null;
}

function updateFullscreenButton() {
    const video = getMainVideo();
    const isFullscreen = video && (
        document.fullscreenElement === video
        || video.webkitDisplayingFullscreen
    );
    fullscreenButton.hidden = !video;
    const label = isFullscreen ? 'Sair da tela cheia' : 'Tela cheia';
    fullscreenButton.setAttribute('aria-label', label);
    fullscreenButton.title = label;
    fullscreenIcon.setAttribute('d', isFullscreen
        ? 'M9 3v6H3M15 3v6h6M21 15h-6v6M9 21v-6H3'
        : 'M9 3H5a2 2 0 0 0-2 2v4M15 3h4a2 2 0 0 1 2 2v4M21 15v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4');
    fullscreenButton.setAttribute('aria-pressed', String(Boolean(isFullscreen)));
    updatePlaybackButton();
}

function updatePlaybackButton() {
    playbackButton.hidden = !mainVideoId || !blockedPlaybackIds.has(mainVideoId);
}

async function toggleVideoFullscreen() {
    const video = getMainVideo();
    if (!video) return;

    try {
        if (document.fullscreenElement) {
            await document.exitFullscreen();
        } else if (video.webkitDisplayingFullscreen) {
            video.webkitExitFullscreen();
        } else if (typeof video.requestFullscreen === 'function') {
            await video.requestFullscreen();
        } else if (typeof video.webkitEnterFullscreen === 'function') {
            video.webkitEnterFullscreen();
        } else {
            throw new Error('Este navegador não oferece tela cheia para vídeos.');
        }
        updateFullscreenButton();
    } catch (error) {
        console.error('Não foi possível abrir a transmissão em tela cheia.', error);
        connectionStatus.innerText = 'Não foi possível abrir a transmissão em tela cheia.';
        connectionStatus.classList.remove('connection-status-connected');
        connectionStatus.classList.add('connection-status-error');
    }
}

function leaveRoom() {
    mediaService.dispose();
    roomService.disconnect();
    sessionStorage.removeItem('screenShareConfig');
    window.location.assign('index.html');
}

shareButton.addEventListener('click', () => {
    const [width, height] = resolutionSelect.value.split('x').map(Number);
    const frameRate = Number(frameRateSelect.value);
    const audio = audioEnabledCheckbox.checked;
    const maxBitrate = Number(bitrateSelect.value);
    mediaService.toggleScreenShare({ width, height, frameRate, audio, maxBitrate });
});
fullscreenButton.addEventListener('click', () => {
    void toggleVideoFullscreen();
});
playbackButton.addEventListener('click', () => {
    const video = getMainVideo();
    if (video && mainVideoId) {
        attemptRemoteVideoPlayback(mainVideoId, video);
    }
});
document.addEventListener('fullscreenchange', updateFullscreenButton);
document.querySelector('.btn-danger:last-child').addEventListener('click', leaveRoom);
connect();
