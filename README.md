# Jarvis

Jarvis is split into two parts in this repository:

- `backend/`: Python voice agent and local tools.
- `frontend/`: Next.js web interface.

## Run on Windows

1. If they do not already exist, copy `.env.example` to `.env` and
   `frontend/.env.example` to `frontend/.env.local`. Add your private LiveKit and Gemini
   values to `.env`; do not commit real keys.
2. Install the Python requirements into the root `.venv` environment:

   ```powershell
   .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
   ```

3. If frontend dependencies are not installed, run `pnpm install` from `frontend/`.
4. Run `.\start_jarvis.ps1` from the repository root to start both parts, or use
   `iniciar.bat` and `frontend/front_end.bat` separately.

Google OAuth files (`credentials.json` and `token.json`) belong in `backend/`. Enable the
Google Drive, Google Docs, Google Sheets, Google Slides, Google Calendar, and Google
Photos Picker APIs in the Google Cloud project associated with `credentials.json`. To
configure Google OAuth, run
`.venv\Scripts\python.exe backend\configurar_google.py` from the repository root. The
Drive OAuth scope is broad: it authorizes Jarvis to access files in the connected
account, and the Drive tools can move items or send them to the reversible trash. Sheets
tools can create spreadsheets in a chosen Drive folder, read and update A1 ranges,
append rows, and clear ranges. Slides tools can create presentations in Drive, read slide
text, add slides, replace text, and remove slides. Both services also expose their
`batchUpdate` API requests for advanced operations such as spreadsheet tab management
and formatting or detailed slide edits. Generic Drive tools can also rename, move, and
send spreadsheet/presentation files to the trash.

Google Photos is separate from Drive. Jarvis can start a Google Photos Picker session and
read only the photos/videos the user explicitly selects through the returned link. This
requires re-running OAuth configuration after enabling the Picker API, so the new Picker
scope is added to `token.json`. Google's current Photos APIs do not grant apps
unrestricted access to a user's entire library, and the Picker does not let Jarvis
create, edit, move, or delete items in Photos. No OAuth setting can remove those API
restrictions.

The web interface requests the browser's current location once per connected Jarvis
session. With the user's authorization, the coordinates are sent to OpenStreetMap
Nominatim to identify an approximate country, state, and city. The names and coordinates
are sent through the active LiveKit session and held in backend session memory only.
The Next.js server keeps a rounded-coordinate lookup key and its place names in a
short-lived in-memory cache for up to six hours; neither is written to disk or committed.
Reverse geocoding is approximate and may be unavailable. OpenStreetMap attribution is
shown in the interface. Revoke browser location access in the browser's site settings
at any time. The reverse-geocoding endpoint can be changed with the server-only
`LOCATION_REVERSE_GEOCODING_URL` environment variable to use a compatible provider if
needed. The public Nominatim service is limited to one request per second; see its
[usage policy](https://operations.osmfoundation.org/policies/nominatim/).

During a connected session, the interface also displays the computer's CPU and memory
usage, aggregate computer network send/receive rates, Brasília local time, location-sharing
coordinates and sharing status, recent notifications, and Jarvis tool activity. When
asked for the current time or date, the agent uses a dedicated `America/Sao_Paulo`
clock tool rather than UTC or the backend machine's timezone. CPU,
memory, and network metrics come from the computer running the Python backend; location
coordinates and system metrics are sent over the active LiveKit session and are not
stored.

The teaching whiteboard is available during a voice session. For requested lessons,
Jarvis can search the web using Gemini Google Search grounding, return cited source links,
and then explain the topic while adding explanatory text, shapes, arrows, and freehand
diagrams to the board. The grounding model can be changed using the optional
`GEMINI_RESEARCH_MODEL` setting (defaults to `gemini-3.8-flash`); Google Search grounding
uses the configured Gemini API key and is subject to Google API availability and usage
limits. Each search request has a 40-second API timeout and a 45-second overall deadline;
the activity panel shows elapsed time for running tools. Users can also draw, add notes,
or upload local images. The board uses a green
chalkboard surface with a wooden frame and white or colored chalk. Board contents are
saved in that browser's local storage and synchronized from Jarvis over the active LiveKit
session. Uploaded images are resized and stored in that browser only; they are not
uploaded to the backend. Photos from the web must be public HTTPS image URLs; local or
private images can be added by the user through the board's image upload.

Local environments, dependencies, build output, application memory, logs, and secrets
are excluded from Git.

## Principais Recursos Recentes

- **Anotações rápidas por voz**: abrir o painel mostra a lista sem selecionar nenhuma anotação; o ditado só começa quando você pede para criar uma anotação. O painel segue o padrão de janelas do JARVIS: pode ser arrastado, minimizado, maximizado e restaurado. Dite o conteúdo e finalize com “pronto”; o JARVIS confirma o salvamento somente depois que a anotação for persistida. Cada anotação mantém seu número mesmo quando a lista muda de ordem. As anotações são independentes dos Cadernos/Notebooks, ficam na pasta privada “Anotações do JARVIS” do Google Drive da conta autorizada e podem ser acessadas em outros PCs conectados à mesma conta. Notas novas, anexos e transcrições do ditado não são gravados no GitHub nem no histórico local do chat; dados locais antigos só são removidos depois que a migração e a verificação no Drive terminam. O JARVIS também pode listar, ler, editar e excluir notas por voz sem confirmação adicional; exclusões são movidas para a lixeira do Drive. Anexos aceitam diferentes tipos de arquivo, com limite total de 50 MB por envio.
- **Equipe de Agentes Especialistas + Customizados**: 9 especialistas nativos (Clínica Odonto, Saúde, Advogado, Trader CME & B3, Investimentos, Comunicação, Pesquisa & Docs, Marketing, Dev / Antigravity) com troca de voz ao vivo e criação/edição de **Especialistas Personalizados** pelo HUD (`Especialistas · Cérebro & Sites`).
- **Base de Conhecimento & RAG (ChromaDB)**: cards de aprendizado por especialista com instruções personalizadas, upload universal de arquivos (PDF, DOCX, XLSX, PPTX, textos, códigos, imagens e mídia) e busca semântica em `especialistas_kb_chunks`.
- **Sites & Cofre Seguro do Windows**: cadastro de sites por especialista com login criptografado no Windows Credential Manager (`keyring`, nunca salvo em JSON/Git) e navegação autônoma no Chrome dedicado do JARVIS (`jarvis_web_agent`).
- **Sincronização Privada Multi-PC (Google Drive)**: backup/sync automático por conta Google conectada para memórias, automações, especialistas/cards/sites, lembretes, atalhos e Clínica Odonto.
- **Histórico Persistente do Chat & HUD Desktop**: histórico salvo localmente com busca e limpeza rápida no chat, Modo Orb transparente arrastável, tela cheia real (ocultando a barra de tarefas) e modularização das ferramentas em `backend/tools_modulos/`.
- **Perfil Local (`backend/usuario_perfil.json`) & Modelos (`backend/modelos_config.py`)**: senhas de PDF, nome e handles locais ficam isolados do Git; modelos Gemini centralizados em um só arquivo.

- **JARVIS no iPhone**: tela leve em `/mobile` (PWA) que conversa por voz e texto com o mesmo Jarvis do PC, pela rede privada Tailscale e com PIN. Veja `JARVIS_IPHONE.md` e rode `configurar_iphone.bat` no PC.

## Testes Automatizados

Execute a suíte de integridade do backend e a checagem do frontend:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
node --check frontend/desktop/main.cjs
pnpm --dir frontend exec tsc --noEmit
```
