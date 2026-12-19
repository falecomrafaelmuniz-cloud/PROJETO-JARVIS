"""Grava os áudios das aulas do curso de idiomas com a voz do Gemini (roda uma vez).

Uso: python backend/gerar_audios_curso.py
Só grava o que falta ou o que teve o texto alterado em frontend/lib/cursos/ingles.json.
"""

import json
import os
import sys
import time
import wave
from pathlib import Path

from dotenv import load_dotenv
from google import genai
from google.genai import types

RAIZ = Path(__file__).resolve().parent.parent
ROTEIRO = RAIZ / "frontend" / "lib" / "cursos" / "ingles.json"
SAIDA = RAIZ / "frontend" / "public" / "cursos" / "ingles"
# Cada modelo tem cota própria: quando um esgota, passa para o próximo
MODELOS = [
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
]
VOZES = {
    "narrador": "Charon",
    "bia": "Leda",
    "tom": "Puck",
    "mae": "Kore",
    "lucy": "Aoede",
}


def gravar(cliente: genai.Client, modelo: str, quem: str, texto: str, destino: Path) -> None:
    resposta = cliente.models.generate_content(
        model=modelo,
        contents=f"Say slowly and clearly: {texto}",
        config=types.GenerateContentConfig(
            response_modalities=["AUDIO"],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=VOZES[quem])
                )
            ),
        ),
    )
    pcm = resposta.candidates[0].content.parts[0].inline_data.data
    with wave.open(str(destino), "wb") as arquivo:
        arquivo.setnchannels(1)
        arquivo.setsampwidth(2)
        arquivo.setframerate(24000)
        arquivo.writeframes(pcm)


def main() -> int:
    load_dotenv(RAIZ / ".env")
    cliente = genai.Client(api_key=os.environ["GOOGLE_API_KEY"])
    roteiro = json.loads(ROTEIRO.read_text(encoding="utf-8"))
    SAIDA.mkdir(parents=True, exist_ok=True)
    indice_path = SAIDA / "audios.json"
    indice = json.loads(indice_path.read_text(encoding="utf-8")) if indice_path.exists() else {}

    modelos = list(MODELOS)
    for aula in roteiro["aulas"]:
        for numero, quadro in enumerate(aula["quadros"], start=1):
            nome = f"{aula['id']}-{numero}.wav"
            chave = f"{quadro['quem']}|{quadro['en']}"
            if indice.get(nome) == chave and (SAIDA / nome).exists():
                continue
            limites = 0
            while True:
                if not modelos:
                    print("cota de voz esgotada; rode de novo mais tarde")
                    return 1
                modelo = modelos[0]
                try:
                    gravar(cliente, modelo, quadro["quem"], quadro["en"], SAIDA / nome)
                except Exception as erro:  # cota/instabilidade da API
                    detalhe = str(erro)
                    print(f"erro {nome} [{modelo}]: {detalhe[:160]}", flush=True)
                    limites += 1
                    # cota diária ou zerada: descarta o modelo; limite por minuto: espera
                    if "PerDay" in detalhe or "limit: 0" in detalhe or limites >= 4:
                        modelos.pop(0)
                        limites = 0
                    else:
                        time.sleep(25)
                    continue
                indice[nome] = chave
                indice_path.write_text(json.dumps(indice, indent=1), encoding="utf-8")
                print(f"ok {nome} [{modelo}] {quadro['en']}", flush=True)
                break
    return 0

if __name__ == "__main__":
    sys.exit(main())
