const assert = require('node:assert/strict');
const {
    after,
    afterEach,
    before,
    beforeEach,
    describe,
    test
} = require('node:test');
const { chromium, expect } = require('@playwright/test');
const { RoomPage } = require('./pages/room-page');
const { startTestEnvironment, stopTestEnvironment } = require('./test-environment');

describe('Regras de negócio do compartilhamento de tela', { timeout: 120_000 }, () => {
    let browser;
    let environment;
    let hostContext;
    let viewerContext;
    let host;
    let viewer;
    let pageErrors;

    before(async () => {
        browser = await chromium.launch({
            channel: 'chrome',
            headless: true,
            args: ['--autoplay-policy=no-user-gesture-required']
        });
    });

    beforeEach(async () => {
        environment = await startTestEnvironment();
        hostContext = await browser.newContext();
        viewerContext = await browser.newContext();
        host = new RoomPage(await hostContext.newPage());
        viewer = new RoomPage(await viewerContext.newPage());
        pageErrors = [];
        await host.installScreenCaptureSimulation();
        await viewer.installScreenCaptureSimulation();
        host.page.on('pageerror', error => pageErrors.push(error.message));
        viewer.page.on('pageerror', error => pageErrors.push(error.message));
        await host.join(environment.baseUrl, environment.roomPassword);
        await viewer.join(environment.baseUrl, environment.roomPassword);
    });

    afterEach(async () => {
        await Promise.all([hostContext?.close(), viewerContext?.close()]);
        host = undefined;
        viewer = undefined;
        hostContext = undefined;
        viewerContext = undefined;
        await stopTestEnvironment(environment);
        environment = undefined;
    });

    after(async () => {
        await browser?.close();
    });

    test('Participantes autenticados veem as demais pessoas na mesma sala', async () => {
        await host.expectParticipantCount(2);
        await viewer.expectParticipantCount(2);
        assert.deepEqual(pageErrors, []);
    });

    test('O compartilhamento ativo entrega os quadros da tela ao participante remoto', async () => {
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');
        await expect(host.connectionStatus).toBeVisible();
        await expect(host.connectionStatus).toHaveText('Conectado');
        await expect(viewer.connectionStatus).toBeVisible();
        await expect(viewer.connectionStatus).toHaveText('Conectado');

        const metrics = await host.shareMetrics();
        assert.equal(metrics.addTrackCalls, 1);
        assert.equal(metrics.removeTrackCalls, 0);
        assert.ok(metrics.negotiationNeeded > 0);
        assert.deepEqual(pageErrors, []);
    });

    test('Permite retomar a reprodução quando o navegador bloqueia o autoplay', async () => {
        await viewer.page.evaluate(() => {
            const nativePlay = HTMLMediaElement.prototype.play;
            let shouldReject = true;
            HTMLMediaElement.prototype.play = function () {
                if (shouldReject && this.srcObject && !this.muted) {
                    shouldReject = false;
                    this.autoplay = false;
                    this.pause();
                    return Promise.reject(new DOMException(
                        'Playback requires a user gesture.',
                        'NotAllowedError'
                    ));
                }
                return nativePlay.call(this);
            };
        });

        await host.startScreenShare();
        await expect(viewer.playbackButton).toBeVisible();
        await viewer.playbackButton.click();
        await viewer.expectRemoteScreenColor('red');
        await expect(viewer.playbackButton).toBeHidden();
        assert.deepEqual(pageErrors, []);
    });

    test('Permite abrir a transmissão principal em tela cheia nos navegadores móveis', async () => {
        await viewer.page.setViewportSize({ width: 390, height: 844 });
        await expect(viewer.fullscreenButton).toBeHidden();
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');
        await expect(viewer.fullscreenButton).toBeVisible();
        await expect(viewer.fullscreenButton).toBeInViewport();
        await expect(viewer.fullscreenButton).toHaveAttribute('aria-label', 'Tela cheia');
        await expect(viewer.fullscreenButton.locator('svg')).toBeVisible();

        await viewer.page.evaluate(() => {
            const video = document.querySelector('#main-video-container .video-tile.is-main video');
            video.requestFullscreen = function () {
                window.__fullscreenTarget = this;
                return Promise.resolve();
            };
        });
        await viewer.fullscreenButton.click();
        assert.equal(await viewer.page.evaluate(() =>
            window.__fullscreenTarget === document.querySelector(
                '#main-video-container .video-tile.is-main video')), true);

        await viewer.page.evaluate(() => {
            const video = document.querySelector('#main-video-container .video-tile.is-main video');
            video.requestFullscreen = undefined;
            video.webkitEnterFullscreen = function () {
                window.__webkitFullscreenTarget = this;
            };
        });
        await viewer.fullscreenButton.click();
        assert.equal(await viewer.page.evaluate(() =>
            window.__webkitFullscreenTarget === document.querySelector(
                '#main-video-container .video-tile.is-main video')), true);
        assert.deepEqual(pageErrors, []);
    });

    test('Quem entra depois consegue ver uma transmissão já em andamento', async () => {
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');

        const lateViewerContext = await browser.newContext();
        try {
            const lateViewer = new RoomPage(await lateViewerContext.newPage());
            await lateViewer.installScreenCaptureSimulation();
            lateViewer.page.on('pageerror', error => pageErrors.push(error.message));

            await lateViewer.join(environment.baseUrl, environment.roomPassword);
            await lateViewer.expectParticipantCount(3);
            await host.expectParticipantCount(3);
            await lateViewer.expectRemoteScreenColor('red');
            assert.deepEqual(pageErrors, []);
        } finally {
            await lateViewerContext.close();
        }
    });

    test('Quem sai e volta consegue ver a transmissão que continuou ativa', async () => {
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');

        await viewerContext.close();
        viewerContext = undefined;
        viewer = undefined;
        await host.expectParticipantCount(1);

        viewerContext = await browser.newContext();
        viewer = new RoomPage(await viewerContext.newPage());
        await viewer.installScreenCaptureSimulation();
        viewer.page.on('pageerror', error => pageErrors.push(error.message));

        await viewer.join(environment.baseUrl, environment.roomPassword);
        await viewer.expectParticipantCount(2);
        await host.expectParticipantCount(2);
        await viewer.expectRemoteScreenColor('red');
        assert.deepEqual(pageErrors, []);
    });

    test('Reconecta a sinalização e renegocia o vídeo após uma queda do WebSocket', async () => {
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');
        const previousViewerId = await viewer.page.locator('#user-id-display').innerText();

        await viewer.page.evaluate(() =>
            window.__screenShareE2E.closeSignalingConnection());

        await expect(viewer.connectionStatus).toBeVisible();
        await expect(viewer.connectionStatus).toContainText('Reconectando');
        await expect.poll(async () =>
            viewer.page.locator('#user-id-display').innerText())
            .not.toBe(previousViewerId);
        await viewer.expectParticipantCount(2);
        await host.expectParticipantCount(2);
        await expect(viewer.shareButton).toBeEnabled();
        await viewer.expectRemoteScreenColor('red');
        assert.deepEqual(pageErrors, []);
    });

    test('Permite reduzir a captura para 480p a 15 FPS e desativar o áudio', async () => {
        await host.resolutionSelect.selectOption('854x480');
        await host.frameRateSelect.selectOption('15');
        await host.audioEnabledCheckbox.uncheck();
        await host.startScreenShare();

        const captureOptions = await host.page.evaluate(() =>
            window.__screenShareE2E.captures[0].options);
        assert.deepEqual(captureOptions.video, {
            width: { ideal: 854 },
            height: { ideal: 480 },
            frameRate: { ideal: 15 }
        });
        assert.equal(captureOptions.audio, false);
        assert.deepEqual(pageErrors, []);
    });

    test('Fechar a janela compartilhada encerra a captura e restaura os controles', async () => {
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');

        await host.closeCapturedWindow();
        await host.expectScreenShareStopped();
        await host.expectReplacementTracks([null]);
        assert.deepEqual(pageErrors, []);
    });

    test('Após fechar a janela, é possível compartilhar outra sem sair da sala ou renegociar', async () => {
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('red');
        const initialMetrics = await host.shareMetrics();

        await host.closeCapturedWindow();
        await host.expectScreenShareStopped();
        await host.expectReplacementTracks([null]);
        await host.startScreenShare();
        await viewer.expectRemoteScreenColor('blue');
        await host.expectStillInRoom();

        const finalMetrics = await host.shareMetrics();
        assert.equal(finalMetrics.captureCount, 2);
        assert.equal(finalMetrics.addTrackCalls, 1);
        assert.equal(finalMetrics.removeTrackCalls, 0);
        assert.deepEqual(finalMetrics.replaceTrackTargets.slice(0, 1), [null]);
        assert.ok(finalMetrics.replaceTrackTargets[1]);
        assert.equal(finalMetrics.negotiationNeeded, initialMetrics.negotiationNeeded);
        assert.deepEqual(pageErrors, []);
    });
});
