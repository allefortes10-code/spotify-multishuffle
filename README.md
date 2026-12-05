# Spotify MultiShuffle

Aplicação web experimental para selecionar playlists e gerar uma sequência de faixas individualmente embaralhadas.

## Publicação no GitHub Pages
1. Abra **Settings → Pages** no repositório.
2. Em **Build and deployment**, escolha **Deploy from a branch**.
3. Selecione a branch **main** e a pasta **/(root)**; toque em **Save**.
4. No Spotify Developer Dashboard, adicione como Redirect URI exatamente:
   https://allefortes10-code.github.io/spotify-multishuffle/
5. Abra o endereço publicado no Safari do iPhone e conecte o Spotify.

## Funcionamento
- OAuth Authorization Code com PKCE; nenhum Client Secret fica no navegador.
- Seleção de playlists privadas e colaborativas, sujeita às permissões e regras de acesso do Spotify.
- Distribuição equilibrada entre playlists e deduplicação por ID de faixa dentro de cada ciclo.
- Requer Spotify Premium e um dispositivo Spotify ativo.

## Limitações
- O iOS pode suspender abas em segundo plano; mantenha a página aberta para monitoramento.
- A fila inicial envia até 100 faixas. A continuidade e o controle da fila dependem dos endpoints e limites vigentes do Spotify.
- O Development Mode do Spotify pode restringir usuários e playlists acessíveis.
- O Redirect URI deve corresponder exatamente ao cadastrado no Spotify Developer Dashboard.
- Este é um projeto experimental, não afiliado ao Spotify.


## Módulo Discover (branch feature/discover-hybrid)

O Discover gera recomendações a partir de todas as playlists marcadas na interface do MultiShuffle.

### Como funciona
- Lê as faixas das playlists selecionadas usando a sessão Spotify já autenticada.
- Cria um perfil com os artistas mais recorrentes.
- Consulta o Last.fm para artistas semelhantes, faixas semelhantes e tags musicais.
- Pesquisa as faixas candidatas no catálogo do Spotify e remove músicas que já estão nas playlists selecionadas.
- Classifica as sugestões com um modelo híbrido: similaridade de artista (45%), similaridade de faixa (40%) e afinidade de tags (15%), renormalizando os pesos quando algum sinal não estiver disponível.
- Permite registrar "Gostei" e "Não gostei"; essas preferências ficam salvas localmente no navegador e influenciam as próximas classificações.

### Configuração do Last.fm
1. Crie uma chave de API gratuita em https://www.last.fm/api/account/create.
2. Conecte-se ao Spotify no MultiShuffle.
3. Selecione uma ou mais playlists.
4. No Discover, cole a chave de API do Last.fm e toque em **Salvar chave**.
5. Toque em **Descobrir músicas**.

A chave Last.fm é uma chave de aplicação, não a senha da conta. Ela é armazenada no localStorage do navegador e enviada apenas ao endpoint oficial do Last.fm. O módulo usa JSONP como alternativa quando o navegador bloqueia chamadas cross-origin.

### Observações e limitações
- O Discover não precisa de novas permissões OAuth do Spotify; utiliza a sessão já concedida para pesquisar o catálogo.
- O módulo é client-side e compatível com hospedagem estática. Não existe backend nem armazenamento central de dados.
- A disponibilidade de resultados depende da cobertura e dos limites da API do Last.fm e do catálogo Spotify.
- A pontuação é uma estimativa de afinidade baseada em dados de similaridade, não uma probabilidade científica de que o usuário gostará da faixa.
- O módulo foi adicionado em uma branch separada para preservar a versão publicada até a validação.
