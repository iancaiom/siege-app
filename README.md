# Summoner's War Siege — site

App estático (React + Vite) para registrar formações de ataque e defesa de
Siege do Summoner's War - Sky Arena. Publicado em
https://iancaiom.github.io/siege-app/

**Este repositório é público e tem só o código do site.** Jogadores,
formações e prints ficam num repositório privado separado, lido e gravado
pelo navegador via API do GitHub. Nunca commite aqui dados, prints ou tokens.

## Usar

Abra a engrenagem (Configurações), cole um token do GitHub com permissão
*Contents: Read and write* só no repositório dos dados e toque em
"Salvar e testar conexão". O token fica apenas no navegador.

O cadastro é manual: não há conexão com IA nem identificação automática.

## Desenvolver

```bash
cd app && npm ci && npm run dev
```

Cada push na `main` publica o site (`.github/workflows/pages.yml`).
`node scripts/sync-catalog.mjs` atualiza o catálogo de monstros; com `--skills`,
também as habilidades (955 páginas do swgt.io, leva alguns minutos).
