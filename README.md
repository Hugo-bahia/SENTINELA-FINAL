# Aether Hospital & Pesquisa — versão 8.0.1 (mapa de internação simplificado)

Aplicação web responsiva em Node.js/Express com autenticação por perfil, banco SQLite e um fluxo operacional inicial de atendimento: recepção → triagem → consulta médica → alta, internação ou medicação no hospital.

## Requisitos
- Node.js 20 ou superior
- npm

## Executar no Windows
1. Extraia o ZIP para uma pasta nova.
2. Abra o PowerShell ou terminal nessa pasta.
3. Execute:
   ```bash
   npm install
   npm start
   ```
4. Abra `http://localhost:3000`.
5. O telão de chamadas fica em `http://localhost:3000/telao` e pode ser aberto em outro monitor/TV.

## Contas de demonstração atuais
| Perfil | E-mail | Senha |
|---|---|---|
| Administrador | `admin@aether.local` | `AetherDemo2026!` |
| Médico(a) | `medico@aether.local` | `MedicoDemo2026!` |
| Enfermagem | `enfermagem@aether.local` | `EnfermagemDemo2026!` |
| Recepção | `recepcao@aether.local` | `RecepcaoDemo2026!` |
| Pesquisa clínica | `pesquisa@aether.local` | `PesquisaDemo2026!` |
| Farmácia | `farmacia@aether.local` | `FarmaciaDemo2026!` |
| Financeiro | `financeiro@aether.local` | `FinanceiroDemo2026!` |
| Laboratório | `laboratorio@aether.local` | `LaboratorioDemo2026!` |

As contas são apenas para testar. O administrador tem acesso a todas as áreas, incluindo triagem, consulta médica, medicação, atestados, internações, equipe e auditoria. Em **Equipe e acessos**, pode cadastrar funcionários e atribuir um perfil.

## Fluxo implementado
1. **Recepção / Pacientes:** cadastro de paciente com prontuário interno e envio explícito para a fila de triagem.
2. **Triagem:** fila, botão para chamar senha no telão, registro de sintomas, pressão arterial, temperatura, frequência cardíaca, saturação, peso, observações e classificação de risco.
3. **Telão:** página pública sem nomes de pacientes; mostra senhas chamadas/aguardando, atualiza automaticamente e pode anunciar a senha com voz do navegador.
4. **Consulta médica:** fila dos pacientes triados, resumo da triagem, avaliação/evolução e decisão de alta, internação ou medicação no hospital.
5. **Medicação:** lista prescrições pendentes e permite à enfermagem/farmácia registrar que a medicação foi administrada.
6. **Internação:** pacientes com decisão de internação aparecem em Leitos e internações; a enfermagem pode registrar unidade e leito.
7. **Atestados médicos:** formulário inicial para atestado/declaração, salvamento e visualização para impressão com cabeçalho Aether. O layout final deve ser ajustado após receber a imagem/modelo do usuário.
8. **Equipe e acessos:** o administrador cadastra usuários e atribui funções.

## Perfis e permissões resumidos
- **Administrador:** acesso total às páginas e ações operacionais.
- **Recepção:** cadastro de pacientes, encaminhamento à triagem, agenda e consulta à lista de internações.
- **Enfermagem:** triagem, sinais vitais, medicações e atribuição de leitos.
- **Médico:** consulta, registro da conduta, alta/internação/medicação e atestados.
- **Farmácia:** estoque e registro de administração de medicação.
- **Pesquisa, financeiro e laboratório:** seus módulos específicos.

## Estrutura
- `server.js`: API, autenticação, permissões, banco SQLite e lógica do fluxo.
- `public/index.html`: login e estrutura do painel.
- `public/styles.css`: estilos da aplicação.
- `public/app.js`: navegação e interfaces operacionais.
- `public/telao.html`: telão de chamadas.
- `aether.db`: banco local criado automaticamente ao iniciar.

## Importante antes de retirar a demonstração
Esta versão implementa o fluxo funcional inicial, mas **ainda não é um sistema clínico pronto para uso real**. O painel principal ainda contém indicadores fictícios; as contas fornecidas são de teste; o modelo de atestado ainda é provisório; não há integração com prontuário eletrônico certificado, sistemas externos ou assinatura digital. Não use dados reais de pacientes neste momento.

Antes de produção, é necessário revisar e testar a lógica com profissionais do hospital, implementar autenticação e sessão de produção, proteção CSRF, HTTPS, backups, recuperação de desastres, permissões por registro, auditoria clínica completa, controles de estoque/dose, validações de segurança do paciente, privacidade e requisitos legais aplicáveis (incluindo LGPD). Configure um `SESSION_SECRET` forte em produção. O telão não exibe nomes para reduzir exposição de dados pessoais.


## Atualizações da versão 4 de testes
- Visão geral exclusiva do administrador, com indicadores calculados do banco local.
- Pesquisa de pacientes por CPF, nome ou prontuário e bloqueio de novo encaminhamento quando há atendimento ativo.
- Almoxarifado de medicamentos com quantidade, estoque mínimo e validade; seleção de itens disponíveis na prescrição.
- Registro da administração reduz a quantidade de estoque e gera aviso ao administrador quando chega ao mínimo.
- Solicitações de reposição enviam notificações ao administrador; notificações e status de leitura são individuais por usuário.
- Internação registra unidade, andar, ala/quarto, número do quarto, maca e leito.
- O administrador pode desativar contas de funcionários, preservando o histórico; a conta desativada perde acesso ao fazer nova requisição.
- Telão com botão para voltar à página anterior.

**Ainda é ambiente de testes, não pronto para uso clínico real.** A prescrição e administração de medicamentos precisam de validação de profissionais, controle de lotes/validade, dupla checagem, auditoria clínica e testes de segurança. Não use dados reais antes da revisão de segurança, privacidade e LGPD.


## Revisão de segurança — versão 5 de revisão

- O servidor não cria contas de demonstração automaticamente quando `NODE_ENV=production`.
- Se o banco estiver vazio em produção, a primeira conta administrativa exige `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` (mínimo de 14 caracteres).
- A criação de prescrição revalida disponibilidade e validade do medicamento dentro de uma transação para reduzir condições de corrida.
- A administração verifica a validade e só conclui se a baixa de estoque também for efetivada na mesma transação.
- A API valida quantidade, estoque mínimo e formato da validade ao cadastrar/atualizar itens.

Estas medidas melhoram a segurança básica, mas não substituem uma auditoria independente, armazenamento de sessão apropriado para produção, proteção CSRF, HTTPS, backups testados, gestão de lotes e revisão clínica/regulatória. As contas padrão listadas acima são apenas para desenvolvimento local.

## Revisão de segurança — pacote 1.1.0 (validação preliminar)

Esta revisão adiciona proteções básicas sem alterar o formato das tabelas clínicas existentes:

- Sessões armazenadas no SQLite, com validade de 12 horas no servidor; o cookie do navegador continua sem `maxAge` (cookie de sessão).
- Cabeçalhos defensivos, limite de tamanho do corpo das requisições e remoção da identificação `X-Powered-By`.
- Proteção CSRF básica para a API: chamadas que alteram dados exigem o cabeçalho `X-Aether-Request: 1`, e a origem, quando informada, precisa corresponder ao host do sistema.
- Limite de 8 tentativas de login por endereço IP em 15 minutos; após login correto, o contador daquele IP é limpo.
- Permissões explícitas para consultar e atualizar o estoque: consulta para administração, médico, enfermagem e farmácia; atualização somente para administração e farmácia.
- Caminho do banco configurável por `AETHER_DB_PATH`. Sem essa variável, o sistema continua usando `aether.db` na pasta do projeto.
- Ferramenta local para redefinir a senha de uma conta administradora sem editar o banco manualmente e sem expor a senha na linha de comando.

### Redefinir a senha do administrador

1. Feche o servidor Aether.
2. Faça uma cópia de segurança do banco (`aether.db`) e mantenha juntos os arquivos auxiliares `aether.db-wal` e `aether.db-shm` se estiverem presentes.
3. Abra o terminal na pasta do projeto e execute `npm run admin:reset`.
4. Informe o e-mail da conta administradora e digite uma nova senha com pelo menos 14 caracteres duas vezes. A digitação da senha não aparece na tela.
5. Inicie o sistema novamente com `npm start` e entre com a nova senha.

O comando altera somente o hash da senha da conta administrativa selecionada, registra a ação na auditoria e encerra as sessões existentes. Ele não apaga pacientes, funcionários, atendimentos ou estoque.

### Banco de dados existente

Por padrão, o servidor usa `aether.db` dentro da pasta do projeto. Se o banco atual estiver em outro local, configure `AETHER_DB_PATH` com o caminho completo antes de iniciar o servidor e use o mesmo caminho ao executar `npm run admin:reset`. No PowerShell do Windows, por exemplo: ` $env:AETHER_DB_PATH="C:\Aether\aether.db" `; no Prompt de Comando: `set AETHER_DB_PATH=C:\Aether\aether.db`. Mantenha o mesmo terminal aberto ao executar o comando de redefinição e iniciar o sistema. Não copie um banco vazio sobre o banco que contém os dados.

**Limitações:** esta é uma etapa de endurecimento preliminar, não uma certificação de segurança nem autorização para uso clínico real. O limitador de login é mantido em memória e reinicia com o servidor; a proteção CSRF é baseada em cabeçalho/origem e deve ser submetida a teste independente. Ainda são necessários HTTPS corretamente configurado, revisão de permissões por prontuário, backups automáticos com teste de restauração, gestão de lotes e validação clínica/regulatória. O modo de demonstração continua não sendo adequado para dados reais.


## Versão 8.0.0 — evolução integrada

### Recursos incluídos nesta etapa
- Agenda de consultas com validação de data/horário e bloqueio de conflito para o mesmo profissional.
- Exames laboratoriais com cadastro, acompanhamento por status e aviso automático ao perfil de Laboratório quando um exame é solicitado.
- Comunicados internos: o administrador pode enviar mensagens a todos os funcionários ou a um perfil específico.
- Mapa visual de leitos: cadastro de unidades hospitalares e leitos, com estados disponível, ocupado (quando vinculado a uma internação), manutenção e higienização.
- Base inicial para múltiplas unidades, com cadastro de unidade e associação dos leitos à unidade.
- Limite de tentativas de login persistido no SQLite, para não reiniciar a contagem ao reiniciar o servidor.
- Reforço de validação de origem e bloqueio explícito de requisições marcadas pelo navegador como cross-site.
- Lista geral de pacientes restrita à Recepção e Administração; enfermagem atua pela fila de triagem e médicos pela fila de consulta.

### Instalação segura para teste
1. Extraia o pacote V8 em uma pasta nova, sem substituir a versão atual.
2. Copie para essa pasta **uma cópia** do banco que deseja testar; mantenha os arquivos auxiliares SQLite juntos se existirem.
3. No PowerShell, defina o caminho para a cópia: `$env:AETHER_DB_PATH="C:\AetherTeste\aether.db"` (ajuste para o caminho real).
4. Execute `npm install` e depois `npm start` no mesmo terminal.
5. Abra `http://localhost:3000`.
6. Para redefinir a senha do administrador, feche o servidor e execute `npm run admin:reset` no mesmo terminal, com `AETHER_DB_PATH` apontando para a cópia de teste.

### Limitações e validação pendente
Esta versão é uma etapa de desenvolvimento/teste e **não está autorizada para uso clínico real**. O mapa cadastral não substitui um sistema de gestão de leitos com alocação transacional completa; o cadastro de unidades ainda é uma base inicial; agenda e exames usam registros estruturados do módulo local e precisam de testes de concorrência, trilha clínica e integração. O reforço CSRF não substitui auditoria independente, HTTPS, política de cookies revisada, proteção por paciente/prontuário, backups automáticos com restauração testada, controles LGPD e validação clínica/regulatória. Teste somente com dados fictícios.

## Mapa de internação — configuração simplificada

- A estrutura padrão oferece cinco andares (1º ao 5º) por unidade hospitalar.
- Cada quarto novo cadastrado recebe exatamente uma maca/leito.
- A equipe escolhe a unidade, o andar e o número do quarto; a identificação do leito é gerada automaticamente.
- O mapa diferencia vagas disponíveis, ocupadas, em manutenção e em higienização.
- Para acomodar um paciente, a equipe seleciona um quarto disponível e vincula uma internação ativa.
- O cadastro de pacientes inclui nome, vínculo e telefone de familiar, amigo próximo ou responsável para contato de emergência.

Registros antigos de quartos com mais de um leito não são apagados por esta atualização; eles continuam preservados no banco. Os novos quartos seguem o padrão de uma maca por quarto.


## Versão 8.1.0 — revisão inicial de leitos e internações

- A configuração de unidades e quartos do mapa passou a ser exclusiva do administrador.
- A recepção deixou de ter acesso ao módulo de leitos.
- A enfermagem continua consultando o mapa e realizando a acomodação de pacientes com internação ativa.
- A atribuição do leito atualiza a situação do quarto para ocupado na mesma transação do vínculo da internação, reduzindo o risco de dupla alocação.
- Na alta médica, o quarto vinculado passa automaticamente para higienização; a enfermagem ou administração pode registrar higienização, manutenção e retorno à disponibilidade.
- Quartos ocupados não podem ter sua situação alterada manualmente.

**Escopo ainda pendente nesta reformulação:** o fluxo de encaminhamento para hospital externo será implementado em área própria, sem reservar nem aparecer no mapa de leitos internos. O desenho visual final dos cinco andares também será refinado a partir da planta de referência.

**Validação:** arquivos JavaScript verificados com `node --check`. Ainda é necessário instalar dependências e executar testes funcionais com banco SQLite descartável antes de considerar esta revisão validada. Continue usando apenas dados fictícios.


## Versão 8.1.1 — plantas interativas dos andares

- Mapa visual em SVG interativo para os cinco andares, com corredores e quartos clicáveis.
- Geração administrativa da planta padrão para uma unidade: 1º andar (24 quartos), 2º (22), 3º (26), 4º (20) e 5º (28), totalizando 120 quartos, cada um com uma maca.
- Os quartos são criados como disponíveis e passam a refletir ocupação, higienização e manutenção conforme os dados do banco.
- A enfermagem pode selecionar quartos disponíveis para acomodar pacientes com internação ativa e atualizar o estado de higienização/manutenção.
- A geração é idempotente: quartos já existentes não são duplicados. Faça backup do banco antes de testar e use dados fictícios.

A planta é desenhada em SVG no próprio sistema para permitir que cada quarto seja um elemento clicável e tenha estado dinâmico; não é uma imagem estática usada como decoração.

## Implantação no Render

O projeto inclui `render.yaml` para criar um Web Service Node.js com verificação de saúde e disco persistente em `/var/data`. O plano configurado é `Starter`, pois o SQLite precisa de disco persistente; o plano Free não oferece discos persistentes.

1. Envie o conteúdo desta pasta para um repositório **privado** no GitHub (não envie banco de dados, `.env`, senhas ou dados de pacientes).
2. No Render, escolha **New → Blueprint** e conecte o repositório. O Render encontrará `render.yaml`.
3. Confirme a criação do serviço e do disco persistente de 1 GB.
4. Quando solicitado, preencha `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` com um e-mail administrativo seu e uma senha forte exclusiva, com pelo menos 14 caracteres. Não use a senha de demonstração.
5. Aguarde o deploy e abra a URL `https://...onrender.com`. O caminho `/healthz` deve responder com `{"ok":true,...}`.
6. Entre com a conta administrativa configurada. Depois, crie os demais funcionários dentro do sistema e mantenha o acesso administrativo protegido.

### Atenção sobre dados e disponibilidade

- **Não use o plano Free com este pacote SQLite.** O filesystem do plano Free é efêmero; dados podem desaparecer em reinicializações/deploys. O Blueprint usa `Starter` e um disco persistente, que exige plano pago. Consulte os preços atuais do Render antes de confirmar.
- O disco persistente deve permanecer montado em `/var/data`; o banco é configurado em `/var/data/aether.db`. Não remova nem recrie o disco sem backup.
- O SQLite exige uma única instância do serviço. Não aumente o número de instâncias enquanto usar esse banco.
- Faça backups regulares e teste a restauração. O snapshot automático do disco não substitui uma política própria de backup.
- O uso de disco persistente pode causar alguns segundos de indisponibilidade durante deploys.
- O pacote ainda é uma versão de desenvolvimento/teste. Antes de qualquer uso clínico real, faça auditoria independente de segurança, privacidade/LGPD, permissões por prontuário, backup/restauração, monitoramento e validação clínica. Use somente dados fictícios até essa aprovação.
