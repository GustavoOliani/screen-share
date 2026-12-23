# Screen Share

Aplicação web para compartilhar a tela em tempo real com outras pessoas em uma sala protegida por senha. O vídeo é transmitido entre os participantes com WebRTC; o backend coordena a entrada na sala e a sinalização por WebSocket, mas não armazena a transmissão.

## Recursos

- Compartilhamento de tela com opções de resolução, taxa de quadros, bitrate máximo e captura opcional de áudio.
- Visualização de várias telas compartilhadas, com miniaturas para escolher a tela principal.
- Entrada de espectadores durante uma transmissão ativa e retorno à sala enquanto o compartilhamento continua.
- Reconexão automática à sinalização e renegociação da conexão de vídeo.
- Reprodução manual quando o navegador bloqueia o autoplay e controles de tela cheia, incluindo suporte a navegadores móveis compatíveis.

## Arquitetura

- `frontend/`: site estático em HTML, CSS e JavaScript; implementa a interface, captura de tela e conexões WebRTC.
- `backend/`: aplicação Java com Spring Boot; gerencia as salas em memória e encaminha mensagens de sinalização via WebSocket.
- `render.yaml`: descreve os serviços separados de frontend e backend na Render.

O servidor mantém o estado dos participantes em memória. Portanto, a configuração atual espera uma única instância do backend. Para redes nas quais a conexão direta entre participantes não funciona, pode ser necessário configurar um servidor TURN; veja [DEPLOY.md](DEPLOY.md).

## Executar localmente

### Pré-requisitos

- Java 21 e Maven.
- Python 3 para servir o frontend localmente.
- Node.js 20 ou compatível para executar os testes do frontend e gerar o site de produção.

1. Na raiz do projeto, crie o arquivo `.env` a partir do exemplo e defina uma senha não vazia para a sala:

   ```powershell
   Copy-Item .env.example .env
   ```

   Configure `ROOM_PASSWORD` em `.env`. `SERVER_PORT` é opcional e, se omitido, o backend usa a porta `8080`.

2. Inicie o backend em um terminal, na raiz do repositório:

   ```powershell
   mvn -f backend\pom.xml spring-boot:run
   ```

3. Sirva o frontend em outro terminal:

   ```powershell
   py -m http.server 5500 --directory frontend
   ```

4. Acesse <http://localhost:5500> e entre com a senha definida em `ROOM_PASSWORD`.

Em `localhost`, o frontend usa `ws://localhost:8080/signal` por padrão. Para outra configuração local, ajuste `frontend/common/config.js`.

## Testes

Na pasta `frontend/`, instale as dependências e execute os testes unitários:

```powershell
npm ci
npm test
```

Para os testes de ponta a ponta, instale o Chrome pelo Playwright e execute:

```powershell
npx playwright install chrome
npm run test:e2e
```

O teste E2E também empacota o backend e requer Java 21 e Maven. Os testes do backend podem ser executados a partir da raiz:

```powershell
mvn -f backend\pom.xml verify
```

## Build do frontend

Para construir o frontend para uma instalação, defina `WEBSOCKET_URL` com o endereço público `wss://` do backend. `ICE_SERVERS_JSON` é opcional; se não for definido, o frontend usa o servidor STUN público configurado no projeto.

```powershell
$env:WEBSOCKET_URL = "wss://seu-backend.example.com/signal"
node frontend\build.mjs
```

O site gerado fica em `frontend/dist`.

## Releases do GitHub

Ao enviar uma tag com prefixo `v` (por exemplo, `v1.0.0`), o GitHub Actions executa os testes, empacota o backend e constrói o frontend sem associá-lo a um servidor específico. Se tudo passar, cria a página da release com notas geradas automaticamente e anexa:

- um `.zip` com o JAR do backend e os arquivos estáticos do frontend;
- o JAR do backend também separado para download.

Para publicar uma release:

```powershell
git tag v1.0.0
git push origin v1.0.0
```

Substitua `v1.0.0` pela versão desejada. O workflow só publica a release depois de os testes e builds passarem. O frontend do pacote sai com o endereço do backend vazio. Para sua instalação, defina `WEBSOCKET_URL` no ambiente e construa e publique o frontend como descrito acima; configure também `ROOM_PASSWORD` no backend. Assim, cada pessoa usa o endereço do próprio backend, sem incluir configuração de uma instalação na release.

## Publicação

Consulte [DEPLOY.md](DEPLOY.md) para publicar os serviços na Render, configurar `ROOM_PASSWORD`, `FRONTEND_ORIGIN`, `WEBSOCKET_URL` e, se necessário, servidores STUN/TURN.
