# JARVIS no iPhone

O cérebro do JARVIS continua rodando no PC (agente Python + LiveKit local + Next.js).
O iPhone vira um "controle remoto com voz": abre uma tela leve no Safari (ou como app na
Tela de Início) e conversa com o mesmo Jarvis, com as mesmas ferramentas, memórias,
agenda, e-mail, WhatsApp e clínica.

```
iPhone (Safari / PWA)  ──Tailscale (rede privada, HTTPS)──►  PC do Jarvis
  /mobile                                                    Next.js :3000  (tela + token)
  voz WebRTC                                                 LiveKit :7880  (wss via :8443)
                                                             agent.py (Gemini Live + tools)
```

## Por que assim

- O backend depende do Windows (janelas, mouse, Office, WhatsApp bridge, Chrome dedicado),
  então ele não roda dentro do iPhone. O jeito de funcionar "do mesmo jeito" é o iPhone
  falar com o PC.
- Tailscale cria uma rede privada só entre os seus aparelhos: nenhuma porta fica aberta
  na internet, e o HTTPS dele resolve a exigência do Safari para usar o microfone.
- Não precisa de Mac, Xcode nem conta de desenvolvedor Apple.

## Configurar (uma vez)

1. No PC: instale o Tailscale (https://tailscale.com/download/windows) e entre na sua conta.
   No painel do Tailscale, ligue **MagicDNS** e **HTTPS Certificates** (Admin → DNS).
2. No PC: dois cliques em `configurar_iphone.bat`. Ele publica a tela e a voz só para a
   sua rede Tailscale, cria o PIN do celular em `frontend/.env.local` e libera o áudio no
   Firewall apenas para a rede Tailscale. No fim mostra o endereço e o PIN.
3. Feche e abra o Jarvis no PC.
4. No iPhone: instale o app Tailscale, entre na mesma conta, abra no Safari o endereço
   mostrado (`https://<seu-pc>.<tailnet>.ts.net/mobile`), digite o PIN e toque no orbe.
5. Compartilhar → **Adicionar à Tela de Início** para abrir como app.

Para trocar o PIN: `configurar_iphone.bat -NovoPin`.

## Segurança

- Pedidos vindos do Tailscale só alcançam `/mobile`, `/api/connection-details` e os
  arquivos da tela (`frontend/middleware.ts`). O HUD completo e as demais rotas `/api`
  continuam só no PC.
- O token do LiveKit só é entregue ao celular com o PIN correto (`frontend/lib/remote-access.ts`).
- Acessos locais (Electron / localhost) e o túnel público da Clínica não mudam.
- O PIN e o endereço ficam em `frontend/.env.local`, que não vai para o Git.

## Variáveis novas (`frontend/.env.local`)

| Variável | Exemplo | Uso |
|---|---|---|
| `LIVEKIT_PUBLIC_URL` | `wss://meu-pc.tail1234.ts.net:8443` | endereço de voz entregue ao celular |
| `JARVIS_MOBILE_PIN` | `482913` | PIN pedido na tela do celular |
