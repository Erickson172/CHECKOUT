# CHECKOUT — Gestão de pagamentos

Dashboard inicial para consulta e confirmação **manual** de pagamentos PayPay e Unitel Money.

## O que já está preparado
- Ecrã de autenticação de administrador (Supabase Auth).
- Indicadores de vendas totais, pendentes, pagas e faturamento confirmado.
- Pesquisa e filtro de vendas.
- Acções de confirmar pagamento ou rejeitar pedido.
- Registo automático das alterações de estado em `sales_audit`.
- Estrutura para guardar código de transacção, comprovativo e dados UTM.

## Configuração necessária
1. Cria um projecto em https://supabase.com/dashboard.
2. No Supabase, abre **SQL Editor**, cola e executa o conteúdo de `supabase/schema.sql`.
3. Em **Project Settings → API**, copia o Project URL e a chave pública (anon/publishable).
4. Coloca esses dois valores em `config.js`. Nunca uses a chave `service_role` no navegador ou no GitHub.
5. Em **Authentication → Users**, cria o utilizador administrador.
6. Atribui ao utilizador a claim `app_metadata.role = admin` através de um processo administrativo seguro. Não uses `user_metadata`, pois o próprio utilizador pode alterá-la.
7. Publica a pasta como site estático (por exemplo, no Render Static Site).

## Importante
- O cliente não consegue criar nem alterar vendas através do painel.
- A aplicação não confirma pagamentos por comprovativo nem por código submetido.
- Só o administrador autenticado pode consultar ou alterar vendas.
- A confirmação no painel **ainda não envia eventos Meta Pixel/UTMify**. O envio será implementado numa função server-side depois de configurarmos os tokens e os dados de atribuição, com idempotência para evitar duplicados.
- O formulário público de criação de pedido, upload privado de comprovativos e a função segura de conversões são etapas seguintes.
