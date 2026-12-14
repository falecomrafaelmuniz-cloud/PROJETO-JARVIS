# Imagem do JARVIS na nuvem. Monte o pacote antes com:
#   python cloud/montar_pacote.py
# e faça o deploy a partir da pasta cloud/pacote_agente.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .
RUN useradd --create-home jarvis && chown -R jarvis /app
USER jarvis

# Baixa os arquivos de modelo do LiveKit durante o build (se houver).
RUN python jarvis_nuvem.py download-files || true

CMD ["python", "jarvis_nuvem.py", "start"]
