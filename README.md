# Lenaarq Estúdio

Ferramenta para transformar projetos de arquitetura em **maquetes 3D navegáveis** e **vídeos de apresentação**.

O caminho de um projeto:

1. **Arquivos.** Envie PDFs das pranchas, fotos, vídeos da maquete e referências. Tudo fica numa pasta do projeto no Google Drive.
2. **Ler com IA.** Marque a planta baixa, os cortes e as fachadas. A IA lê as cotas e monta um rascunho com paredes, portas, janelas, cômodos, níveis, coberturas e escadas.
3. **Planta.** Revise e ajuste no editor 2D, por cima da planta original calibrada na escala certa. Também dá para desenhar do zero.
4. **Maquete 3D.** A maquete é gerada automaticamente e tem:
   - modos Órbita e Caminhar;
   - corte e vista noturna;
   - entrada direta em cada ambiente;
   - passeio automático, gravado em vídeo direto no navegador;
   - exportação como um único arquivo HTML, que abre em qualquer navegador.

O exemplo "Residencial Âmago" já vem pronto na tela inicial.

## Como colocar no ar (uma vez)

### 1. Vercel

1. Em [vercel.com](https://vercel.com), clique em **Add New → Project** e importe o repositório `telesouttax/lenaarq`.
2. Em **Framework Preset**, escolha **Other**. Não precisa de comando de build.
3. Clique em **Deploy**. Anote o endereço gerado, por exemplo `https://lenaarq.vercel.app`.

Enquanto o Google não estiver configurado, a ferramenta já funciona salvando os projetos só no navegador de quem usa.

### 2. Google Drive (onde os projetos ficam salvos)

1. Abra o [Google Cloud Console](https://console.cloud.google.com/) com a conta Google dona do Drive e crie um projeto chamado `Lenaarq`.
2. Vá em **APIs e serviços → Biblioteca**, procure **Google Drive API** e clique em **Ativar**.
3. Vá em **APIs e serviços → Tela de consentimento OAuth**:
   - tipo **Externo**;
   - nome do app `Lenaarq Estúdio` e o seu e-mail;
   - em **Escopos**, adicione `.../auth/drive.file`;
   - em **Usuários de teste**, adicione o seu e-mail e o da Helena.
4. Vá em **Credenciais → Criar credenciais → ID do cliente OAuth**:
   - tipo **Aplicativo da Web**;
   - em **Origens JavaScript autorizadas**, coloque o endereço do Vercel (`https://lenaarq.vercel.app`);
   - não precisa de URI de redirecionamento.
5. Copie o **ID do cliente**, que termina em `.apps.googleusercontent.com`.
6. No Vercel, vá em **Settings → Environment Variables** e crie `GOOGLE_CLIENT_ID` com esse valor. Depois faça **Redeploy**.

Os projetos ficam na pasta **Lenaarq Projetos** do Drive da conta que entrar na ferramenta. Para tudo ir para o mesmo Drive, entrem sempre com a mesma conta Google. A permissão `drive.file` só deixa a ferramenta ver os arquivos que ela mesma criou, e nada mais do Drive.

### 3. IA que lê as plantas

**Gemini (gratuito, recomendado para começar)**

1. Em [aistudio.google.com](https://aistudio.google.com/apikey), clique em **Create API key**.
2. No Vercel, crie a variável `GEMINI_API_KEY` com a chave e faça **Redeploy**.

O plano gratuito tem limite de pedidos por minuto e por dia, o que é suficiente para alguns projetos por dia. No plano gratuito, o Google pode usar o conteúdo enviado para melhorar os produtos dele.

**Claude (opcional, pago por uso)**

1. Crie uma chave em [console.anthropic.com](https://console.anthropic.com). Essa conta é separada da assinatura do claude.ai e cobra por uso.
2. No Vercel, crie a variável `ANTHROPIC_API_KEY`.

Com a chave configurada, a opção Claude aparece na etapa 2. O modelo padrão é `claude-opus-5-5`; para trocar, crie `CLAUDE_MODEL`.

| Variável | Para que serve | Obrigatória |
|---|---|---|
| `GOOGLE_CLIENT_ID` | Login Google e salvar no Drive | Para usar o Drive |
| `GEMINI_API_KEY` | Leitura das plantas com Gemini (grátis) | Para usar a IA |
| `GEMINI_MODEL` | Trocar o modelo Gemini (padrão `gemini-2.5-flash`) | Não |
| `ANTHROPIC_API_KEY` | Leitura das plantas com Claude (pago) | Não |
| `CLAUDE_MODEL` | Trocar o modelo Claude (padrão `claude-opus-5-5`) | Não |

## Dicas de uso

- **Calibrar a escala:** em *Planta → Escolher planta de fundo*, escolha a página da planta baixa. Depois clique nas duas pontas de uma cota conhecida (por exemplo, 9,25 m) e digite a medida.
- **Lado externo das paredes:** é detectado pelos cômodos desenhados. Desenhe os cômodos para os materiais externo e interno ficarem certos.
- **Volumes com alturas diferentes:** dê uma altura própria às paredes daquele volume e crie uma cobertura para cada volume.
- **Sobrados:** use *+ Pavimento*, com o nível do piso de cada andar, e ligue os andares com uma escada.
- **Vídeo:** a gravação acontece em tempo real no navegador. Deixe a aba aberta e visível. No Chrome e no Edge sai em MP4 ou WebM.

## Estrutura

```
index.html          app (sem etapa de build)
src/app.js          telas: projetos, arquivos, IA, planta, maquete
src/model.js        formato do projeto e exemplo Âmago
src/editor.js       editor de planta 2D (SVG)
src/viewer.js       gerador 3D + passeio + gravação de vídeo (Three.js)
src/viewer-ui.js    painel de controles do 3D (também usado no HTML exportado)
src/storage.js      Google Drive (drive.file) ou armazenamento local
src/files.js        PDF → imagens (pdf.js), compressão para a IA
api/analisar.js     função do Vercel que chama Gemini ou Claude
api/config.js       entrega ao navegador as configurações públicas
amago-3d/           primeira maquete feita à mão e o vídeo cinematográfico
```
