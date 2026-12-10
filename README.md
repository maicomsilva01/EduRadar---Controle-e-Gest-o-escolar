# EduRadar — Gestão de Frequência e Busca Ativa Escolar

Plataforma integrada para acompanhamento da frequência escolar, prevenção à evasão, gestão de Busca Ativa e emissão de relatórios legais em conformidade com a **LDB (Lei nº 9.394/96)** e o **ECA (Lei nº 8.069/90)**.

---

## Principais Funcionalidades

- **Chamada Rápida e Presença por QR Code**
  - Registro de chamada diária ou por aula/disciplina, com suporte a justificativas, anexos e dias de reposição.
  - Geração e leitura de QR Code em sala de aula com atualização em tempo real.
  - Suporte offline com fila local e sincronização automática ao restabelecer a conexão.
  - Cadastro de séries, turmas e estudantes com importação assistida por IA a partir de listas em PDF.

- **Motor de Alertas e Semáforo de Evasão**
  - Monitoramento contínuo da frequência por aluno com níveis de alerta configuráveis (**Verde**, **Amarelo** e **Vermelho**).
  - Indicadores visuais em tempo real para atuação preventiva antes da perda do vínculo escolar.

- **CRM / Kanban de Busca Ativa Escolar**
  - Acompanhamento completo de casos críticos, registro de tentativas de contato, tarefas recorrentes e histórico de visitas domiciliares.

- **Análise Preditiva e Geolocalização**
  - Validação de endereços e planejamento de rotas em campo utilizando Google Maps Platform.

- **Hub de Comunicação e WhatsApp**
  - Gestão de contatos de responsáveis (LGPD opt-in), lembretes de retorno em 24h e disparo via API Oficial do WhatsApp Business (Meta Cloud API) ou deep link.
  - Redação de mensagens estruturadas assistida por Inteligência Artificial no servidor.

- **Relatórios Oficiais (FICAI) e Executivos**
  - Emissão de documentos FICAI e relatórios mensais em PDF com cabeçalho/timbre e rodapé institucional personalizáveis por escola.

- **Painel Administrativo, Calendário Escolar e SMTP**
  - Controle de acesso baseado em funções (RBAC) com isolamento estrito por unidade escolar (`schoolId`).
  - Calendário letivo com importação inteligente de PDF via IA, controle de feriados/recessos e dias extras.
  - Lembretes automatizados para docentes (registro de ponto e encerramento de bimestres), configuração de faixas horárias, templates de remuneração pedagógica e credenciais SMTP próprias da escola armazenadas com criptografia AES-256-GCM no servidor.
  - Backups agendados e exportação em CSV/JSON.

- **Painel do Desenvolvedor e Licenciamento**
  - Gestão multi-unidade, auditoria de ações, controle de licenças escolares e cobrança integrada via Stripe (Cartão e Pix).

---

## Tecnologias Utilizadas

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts, jsPDF (`jspdf`, `jspdf-autotable`), `qrcode`, `jsqr`, `@vis.gl/react-google-maps`
- **Backend:** Node.js, Express (`server.ts`), TSX
- **Banco de Dados e Autenticação:** Firebase Authentication e Cloud Firestore (com regras de segurança isoladas por escola em `firestore.rules`)
- **Inteligência Artificial:** `@google/genai` (Gemini API executada exclusivamente no servidor)
- **Pagamentos e Mensageria:** Stripe SDK (`stripe`), Nodemailer (SMTP) e Meta WhatsApp Cloud API

---

## Estrutura Básica do Projeto

├── server.ts                  # Servidor Express (APIs, proxy seguro, SMTP, PDF/IA, Stripe, Vite)
├── firestore.rules            # Regras de segurança do Cloud Firestore (isolamento por escola)
├── firebase-blueprint.json    # Schema e mapeamento das coleções no Firestore
├── .env.example               # Modelo de variáveis de ambiente (sem segredos reais)
└── src/
    ├── App.tsx                # Shell principal da aplicação e roteamento por perfil
    ├── components/            # Módulos visuais (Chamada, QR Code, Kanban, Mapas, Calendário, Admin, etc.)
    ├── services/              # Integrações Firebase, armazenamento local, PDFs, SMTP e automações
    ├── types/                 # Tipagens TypeScript da aplicação
    └── utils/                 # Utilitários de estrutura escolar e formatação

---

## Como Executar Localmente

### Pré-requisitos
- **Node.js** 20+ (ou runtime compatível com `npm` / `tsx`)
- Projeto Firebase configurado com **Authentication** e **Cloud Firestore**

### Passo a passo

1. **Instale as dependências:**
   npm install

2. **Configure as variáveis de ambiente:**
   Copie o arquivo de exemplo e preencha suas chaves no `.env` (nunca envie o arquivo `.env` para o repositório):
   cp .env.example .env

   Principais variáveis disponíveis em `.env.example`:
   - `GEMINI_API_KEY`: Chave da API Gemini para leitura de PDFs e geração de rascunhos no servidor.
   - `APP_URL`: URL base da aplicação.
   - `VITE_GOOGLE_MAPS_API_KEY` / `GOOGLE_MAPS_API_KEY`: Chaves do Google Maps Platform (mapas e geocodificação).
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (ou `RESEND_API_KEY` / `RESEND_FROM`): Configuração padrão de envio de e-mails.
   - `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`: Integração de pagamentos e Pix via Stripe.
   - `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_CLOUD_PHONE_NUMBER_ID`: Credenciais opcionais da API Oficial do WhatsApp Business.

3. **Inicie o ambiente de desenvolvimento (porta `3000`):**
   npm run dev

### Outros Comandos

- **Validar tipagem TypeScript:** `npm run lint`
- **Gerar build de produção do frontend:** `npm run build`
- **Executar em produção:** `npm run start`

---

## Segurança e Privacidade (LGPD)

- Chaves privadas de IA, Stripe, WhatsApp Cloud API e senhas SMTP permanecem exclusivamente no servidor (`server.ts`).
- O acesso aos dados no Firestore é segmentado por unidade escolar (`schoolId`) e validado por perfil de usuário (`developer`, `admin`, `operator`).
- Logs de envio e comunicados aos responsáveis respeitam o registro de consentimento (`whatsappOptIn`).

---

## Direitos Reservados

© 2026 Todos os direitos reservados a **Estefania Silva Soluções Tecnológicas** — CNPJ: **40136807/0001-70**  
**Desenvolvedor TI:** Maicom C. da Silva
