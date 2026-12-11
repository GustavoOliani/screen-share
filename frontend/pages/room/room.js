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
const resolutionSelect = document.getElementById('resolution-select');
const frameRateSelect = document.getElementById('frame-rate-select');
const bitrateSelect = document.getElementById('bitrate-select');
const codecStatus = document.getElementById('codec-status');
const localScreenId = '__local-screen__';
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
            bitrateSelect.disabled = true;
            addVideoTile(localScreenId, stream);
        },
        onLocalScreenShareEnded: () => {
            shareButton.innerText = 'Compartilhar Tela';
            shareButton.className = 'btn-success';
            resolutionSelect.disabled = false;
            frameRateSelect.disabled = false;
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
    updateConnectionStatusVisibility();
}

function showReconnecting(attempt, delayMs, hasConnectedBefore) {
    isReconnecting = true;
    connectionStatus.innerText = `${hasConnectedBefore ? 'Reconectando' : 'Conectando'}... `
        + `tentativa ${attempt} (nova tentativa em ${Math.ceil(delayMs / 1000)} s)`;
    connectionStatus.classList.remove('connection-status-connected', 'connection-status-error');
    updateConnectionStatusVisibility();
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
    updateConnectionStatusVisibility();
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
        card.querySelector('video').srcObject = stream;
        updateConnectionStatusVisibility();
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

    card.appendChild(header);
    card.appendChild(video);

    if (!mainVideoId) {
        mainVideoId = id;
        card.classList.add('is-main');
        mainVideoContainer.appendChild(card);
        placeholder.hidden = true;
    } else {
        card.classList.add('is-thumbnail');
        thumbnailStrip.appendChild(card);
    }
    updateConnectionStatusVisibility();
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
}

function removeVideoTile(id) {
    const card = document.getElementById(`card-${id}`);
    if (!card) return;

    const wasMainVideo = mainVideoId === id;
    card.remove();

    if (wasMainVideo) {
        mainVideoId = undefined;
        const nextThumbnail = thumbnailStrip.firstElementChild;
        if (nextThumbnail) {
            setMainVideo(nextThumbnail.id.substring('card-'.length));
        }
    }
    updateConnectionStatusVisibility();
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

function updateConnectionStatusVisibility() {
    connectionStatus.hidden = !hasConnectionError
        && !isReconnecting
        && Boolean(document.querySelector('.video-tile'));
}

function checkPlaceholder() {
    placeholder.hidden = Boolean(mainVideoId);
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
    const maxBitrate = Number(bitrateSelect.value);
    mediaService.toggleScreenShare({ width, height, frameRate, maxBitrate });
});
document.querySelector('.btn-danger:last-child').addEventListener('click', leaveRoom);
connect();
