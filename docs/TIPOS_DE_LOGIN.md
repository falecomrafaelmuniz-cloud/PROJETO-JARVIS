# Tipos de login que o JARVIS reconhece (Cofre de sites)

Cada site é cadastrado no índice local `backend/cofre_sites_index.json` (fora do Git, um por PC) com um **método**.
O login automático roda quando o JARVIS abre o site (`jarvis_web_agent._auto_login_google_se_cadastrado_sync`).
Cooldown de 20 s por site. O JARVIS **para e avisa** em CAPTCHA, 2FA ou senha recusada, e nunca tenta contornar.

| Método (`metodo`) | Quando usar | Como cadastrar | O que o JARVIS faz |
|---|---|---|---|
| `senha` (ou ausente) | Site com usuário/CPF/e-mail + senha, em 1 ou 2 telas (Clear, bancos, gov.br sem 2FA) | `salvar_credencial_site_cofre` ou painel de sites do JARVIS. Senha no Gerenciador de Credenciais do Windows. **Nunca passar a senha pelo chat/voz** | Aceita cookies, clica em Entrar se estiver na home, digita usuário, avança, espera a tela da senha, digita e entra |
| `google` | Site com botão "Continuar com Google" (Make) | `salvar_login_google_site_cofre` com `usar_botao_google=True` (ou com o e-mail da conta) | Aceita cookies, clica em Sign in e em Continue with Google, escolhe a conta no seletor |
| `chrome` | Login e senha já salvos no Gerenciador de Senhas do Google | `salvar_login_google_site_cofre` sem e-mail | Clica em Entrar, deixa o Chrome preencher e confirma. Só funciona se a senha estiver salva para **aquele mesmo domínio** |

## Onde cadastrar
Painel **Cofre de Logins** (menu lateral > Ferramentas). Botão **Cadastrar site**, depois escolha "Como você entra neste site?" (usuário e senha / botão do Google / senha salva no Chrome). Para senha, ela vai direto ao Cofre do Windows pelo comando `jarvis_especialistas_kb.py save_credential` (stdin), pela rota `/api/cofre`, sem passar pelo modelo. Por voz, o JARVIS cadastra só os métodos sem senha (`google` e `chrome`) e lista/remove/abre os sites.

## Padrões observados (acrescentar um por site novo)

| Site | Padrão | Observações |
|---|---|---|
| make.com | Home com "Sign in" -> tela de login com "Continue with Google" | Banner de cookies (OneTrust) cobre o botão. Domínio de login muda (`eu1.make.com`); cadastrar `make.com` cobre os subdomínios |
| clear.com.br | CPF em `portal.clear.com.br/login` (botão "Acessar" fica desabilitado até digitar) -> senha em `authenticate.clear.com.br` | Banner "ACEITAR COOKIES". Chrome salva a senha só no domínio `authenticate`, então o modo `chrome` não preenche o CPF. Dois CPFs podem estar salvos: o cadastro deve ter o CPF certo. Verificar se a senha usa teclado virtual |
| gov.br | Botão "Entrar com gov.br" -> CPF -> senha (`sso.acesso.gov.br`) -> muitas vezes 2FA | O botão "Entrar com gov.br" ainda não é reconhecido na home; 2FA sempre exige o usuário |

## Regras ao adicionar um tipo novo
1. Reproduzir num navegador isolado (Playwright) com uma página de teste local, nunca com credencial real em log ou chat.
2. Nunca digitar usuário em campo genérico de página que não parece de login (evita preencher busca de site já logado).
3. Só reconhecer a etapa pelo conteúdo da página (campo de senha, campo de usuário, botão), nunca por coordenada.
4. Acrescentar a linha na tabela acima.
