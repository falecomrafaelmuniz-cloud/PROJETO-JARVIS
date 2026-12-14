"""Monta a pasta cloud/pacote_agente com tudo que o deploy do agente precisa.

O agente reaproveita 3 arquivos do backend do PC; este script os copia para
cloud/pacote_agente/compartilhado, junto com o código do agente e o Dockerfile.
Depois é só rodar o deploy (ex.: `lk agent create`) de dentro dessa pasta.
Nenhum segredo é copiado.
"""

from __future__ import annotations

import shutil
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ORIGEM_AGENTE = RAIZ / "cloud" / "agente"
DESTINO = RAIZ / "cloud" / "pacote_agente"
ARQUIVOS_BACKEND = ("google_workspace.py", "prompts.py", "modelos_config.py")
ARQUIVOS_AGENTE = (
    "jarvis_nuvem.py",
    "ferramentas_nuvem.py",
    "requirements.txt",
    "Dockerfile",
    ".dockerignore",
)


def main() -> None:
    if DESTINO.exists():
        shutil.rmtree(DESTINO)
    (DESTINO / "compartilhado").mkdir(parents=True)
    for nome in ARQUIVOS_AGENTE:
        shutil.copy2(ORIGEM_AGENTE / nome, DESTINO / nome)
    for nome in ARQUIVOS_BACKEND:
        shutil.copy2(RAIZ / "backend" / nome, DESTINO / "compartilhado" / nome)
    print(f"Pacote pronto em {DESTINO}")


if __name__ == "__main__":
    main()
