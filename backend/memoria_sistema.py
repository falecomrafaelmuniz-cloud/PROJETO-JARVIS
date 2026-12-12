"""Infraestrutura de memória (longo e curto prazo) e cache limitado, extraída de agent.py."""

import atexit
import json
import logging
import os
import threading
import time
import weakref
from collections import OrderedDict
from datetime import datetime

import chromadb
from google import genai

from modelos_config import MODELO_EMBEDDING

logger_memoria = logging.getLogger("jarvis.memoria")

CHAVE_API = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")

_lock_memorias_txt = threading.Lock()


class MemoriaGemini:
    def __init__(self, chave):
        self.cliente = genai.Client(api_key=chave)
        
    def name(self):
        return "MemoriaGemini"
        
    def __call__(self, input):
        # Modelo de embeddings atualizado
        resposta = self.cliente.models.embed_content(
            model=MODELO_EMBEDDING,
            contents=input,
        )
        if not resposta.embeddings or any(embedding.values is None for embedding in resposta.embeddings):
            raise ValueError("A API do Gemini não retornou embeddings válidos.")
        resposta = {"embedding": [embedding.values for embedding in resposta.embeddings]}
        
        # Tratamento de segurança para garantir que o formato devolvido seja Lista de Listas
        if isinstance(resposta, dict) and 'embedding' in resposta:
            emb = resposta['embedding']
            if emb and isinstance(emb[0], (float, int)):
                return [emb]
            return emb
        elif isinstance(resposta, list):
            return [e.get('embedding', []) for e in resposta]
            
        return resposta.get('embedding', [])

    # Correção: O ChromaDB exige que o parâmetro se chame 'input' na hora de BUSCAR
    def embed_query(self, input):
        return self.__call__(input)
        
    def embed_documents(self, input):
        return self.__call__(input)

# Caminho absoluto: o banco real fica na raiz do projeto, qualquer que seja o diretório de onde o Python foi iniciado.
_RAIZ_PROJETO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cliente_chroma = chromadb.PersistentClient(path=os.path.join(_RAIZ_PROJETO, "memoria_jarvis"))

colecao_memoria = cliente_chroma.get_or_create_collection(
    name="memorias_longo_prazo",
    embedding_function=MemoriaGemini(CHAVE_API)
)
DISTANCIA_MAXIMA_MEMORIA = 0.85
# --- FIM CONFIGURAÇÃO DA MEMÓRIA ---


class MemoriaCurtoPrazo:
    """Buffer persistente de contexto e curto prazo (falas, ações, chat e análises de anexos)."""

    _ATRASO_GRAVACAO_S = 1.5
    # Compartilhado entre instâncias: todas podem escrever no mesmo arquivo .tmp
    _lock_escrita = threading.Lock()
    _instancias: "weakref.WeakSet[MemoriaCurtoPrazo]" = weakref.WeakSet()

    def __init__(
        self,
        capacidade: int = 60,
        arquivo_estado: str | None = None,
        arquivo_chat: str | None = None,
    ):
        from collections import deque

        base_dir = os.path.dirname(os.path.abspath(__file__))
        self._capacidade = max(10, int(capacidade or 60))
        self._arquivo_estado = arquivo_estado or os.path.join(base_dir, "memoria_curto_prazo.json")
        self._arquivo_chat = arquivo_chat or os.path.join(base_dir, "historico_chat_jarvis.json")
        self._eventos: deque[dict] = deque(maxlen=self._capacidade)
        self._anexos: deque[dict] = deque(maxlen=5)
        self._chamadas: dict[str, str] = {}
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None
        self._pendente = False
        self._carregar_estado()
        self._instancias.add(self)

    @staticmethod
    def _eh_ruido_boot(texto: str) -> bool:
        low = " ".join(str(texto or "").split()).lower()
        if not low:
            return True
        if low.startswith("inicialização concluída.") or low.startswith("inicializacao concluida."):
            return True
        if low.startswith("[sistema interno") or low.startswith("[anexos enviados no chat do jarvis:"):
            return True
        if low in {
            "sistemas online, chefe.",
            "e aí, chefe! sistemas online, tudo pronto por aqui.",
            "de volta no comando, chefe! jarvis maestro na escuta.",
        }:
            return True
        return False

    @staticmethod
    def _limite_por_tipo(tipo: str) -> int:
        if tipo == "ANEXO":
            return 4000
        if tipo in ("USUARIO", "JARVIS"):
            return 900
        return 350

    def _carregar_estado(self) -> None:
        try:
            if not os.path.isfile(self._arquivo_estado):
                return
            with open(self._arquivo_estado, "r", encoding="utf-8") as f:
                dados = json.load(f)
            if not isinstance(dados, dict):
                return
            for ev in dados.get("eventos", [])[-self._capacidade:]:
                if isinstance(ev, dict) and ev.get("texto"):
                    self._eventos.append(
                        {
                            "ts": float(ev.get("ts") or 0.0),
                            "tipo": str(ev.get("tipo") or "JARVIS"),
                            "texto": str(ev.get("texto") or ""),
                        }
                    )
            for ax in dados.get("anexos", [])[-5:]:
                if isinstance(ax, dict) and (ax.get("analise") or ax.get("nomes")):
                    self._anexos.append(
                        {
                            "ts": float(ax.get("ts") or 0.0),
                            "nomes": list(ax.get("nomes") or []),
                            "mensagem": str(ax.get("mensagem") or ""),
                            "analise": str(ax.get("analise") or ""),
                            "meta": list(ax.get("meta") or []),
                        }
                    )
        except Exception as erro:
            logger_memoria.warning("evento=carregar_memoria_curta status=erro motivo=%s", erro)

    def _agendar_gravacao(self) -> None:
        """Agrupa as alterações dos próximos segundos numa única escrita, fora do event loop."""
        with self._lock:
            self._pendente = True
            if self._timer is None:
                self._timer = threading.Timer(self._ATRASO_GRAVACAO_S, self.flush)
                self._timer.daemon = True
                self._timer.start()

    def flush(self) -> None:
        """Grava imediatamente o que estiver pendente."""
        with self._lock_escrita:
            with self._lock:
                if self._timer is not None:
                    self._timer.cancel()
                    self._timer = None
                if not self._pendente:
                    return
                self._pendente = False
                payload = {
                    "eventos": list(self._eventos),
                    "anexos": list(self._anexos),
                }
            self._salvar_estado(payload)

    @classmethod
    def flush_todas(cls) -> None:
        for memoria in list(cls._instancias):
            memoria.flush()

    def _salvar_estado(self, payload: dict) -> None:
        try:
            pasta = os.path.dirname(os.path.abspath(self._arquivo_estado))
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            tmp_path = f"{self._arquivo_estado}.tmp"
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
            os.replace(tmp_path, self._arquivo_estado)
        except Exception as erro:
            logger_memoria.warning("evento=salvar_memoria_curta status=erro motivo=%s", erro)

    def registrar(self, tipo: str, texto: str) -> None:
        texto = " ".join(str(texto or "").split())
        if self._eh_ruido_boot(texto):
            return
        limite = self._limite_por_tipo(tipo)
        if len(texto) > limite:
            texto = texto[:limite] + "…"
        agora = time.time()
        if self._eventos:
            ultimo = self._eventos[-1]
            if (
                ultimo.get("tipo") == tipo
                and ultimo.get("texto") == texto
                and abs(agora - float(ultimo.get("ts") or 0.0)) < 15.0
            ):
                return
        with self._lock:
            self._eventos.append({"ts": agora, "tipo": tipo, "texto": texto})
        self._agendar_gravacao()

    def registrar_anexo(
        self,
        nomes: list[str],
        mensagem: str,
        analise: str,
        anexos_meta: list[dict] | None = None,
    ) -> None:
        nomes_limpos = [str(n).strip() for n in (nomes or []) if str(n).strip()] or ["anexo"]
        msg_limpa = " ".join(str(mensagem or "").split())[:500]
        analise_limpa = str(analise or "").strip()[:4000]
        if not analise_limpa and not nomes_limpos:
            return
        meta_leve = []
        for a in (anexos_meta or [])[:5]:
            if isinstance(a, dict):
                meta_leve.append(
                    {
                        "nome": str(a.get("nome") or ""),
                        "caminho": str(a.get("caminho") or ""),
                        "tipo": str(a.get("tipo") or ""),
                        "mime": str(a.get("mime") or ""),
                    }
                )
        agora = time.time()
        novo_anexo = (
            {
                "ts": agora,
                "nomes": nomes_limpos,
                "mensagem": msg_limpa,
                "analise": analise_limpa,
                "meta": meta_leve,
            }
        )
        resumo_ev = (
            f"Arquivos: {', '.join(nomes_limpos)} | "
            f"Pergunta: {msg_limpa or '(sem texto)'} | "
            f"Conteúdo: {analise_limpa}"
        )[:4000]
        with self._lock:
            self._anexos.append(novo_anexo)
            self._eventos.append({"ts": agora, "tipo": "ANEXO", "texto": resumo_ev})
            self._pendente = True
        self.flush()

    def obter_ultimos_anexos_meta(self) -> list[dict]:
        for ax in reversed(self._anexos):
            validos = [
                m for m in (ax.get("meta") or [])
                if isinstance(m, dict) and os.path.isfile(str(m.get("caminho") or ""))
            ]
            if validos:
                return validos
        return []

    def _carregar_turnos_historico_chat(self, limite: int = 20) -> list[dict]:
        try:
            if not os.path.isfile(self._arquivo_chat):
                return []
            with open(self._arquivo_chat, "r", encoding="utf-8") as f:
                dados = json.load(f)
            if not isinstance(dados, list):
                return []
            turnos: list[dict] = []
            for item in dados[-max(10, limite * 2):]:
                if not isinstance(item, dict):
                    continue
                role = str(item.get("role") or "").lower().strip()
                if role == "user":
                    tipo = "USUARIO"
                elif role in ("assistant", "specialist"):
                    tipo = "JARVIS"
                else:
                    continue
                txt = " ".join(str(item.get("text") or "").split())
                if self._eh_ruido_boot(txt):
                    continue
                if role == "specialist" and item.get("agentName"):
                    txt = f"[Especialista {item.get('agentName')}] {txt}"
                if len(txt) > 900:
                    txt = txt[:900] + "…"
                raw_ts = float(item.get("timestamp") or 0.0)
                ts_sec = raw_ts / 1000.0 if raw_ts > 1e12 else raw_ts
                turnos.append({"ts": ts_sec, "tipo": tipo, "texto": txt})
            return turnos[-limite:]
        except Exception as erro:
            logger_memoria.warning("evento=ler_historico_chat_memoria status=erro motivo=%s", erro)
            return []

    def _mesclar_eventos_com_chat(self, ultimos: int = 20) -> list[dict]:
        limite = max(1, min(int(ultimos or 20), 60))
        combinado = list(self._eventos) + self._carregar_turnos_historico_chat(limite=max(20, limite))
        combinado.sort(key=lambda e: float(e.get("ts") or 0.0))

        dedup: list[dict] = []
        for ev in combinado:
            tipo = str(ev.get("tipo") or "")
            txt = str(ev.get("texto") or "").strip()
            ts = float(ev.get("ts") or 0.0)
            if not txt:
                continue
            txt_norm = txt.lower()
            duplicado = False
            for prev in reversed(dedup[-6:]):
                if prev.get("tipo") != tipo:
                    continue
                prev_norm = str(prev.get("texto") or "").strip().lower()
                if prev_norm == txt_norm and abs(ts - float(prev.get("ts") or 0.0)) <= 90.0:
                    duplicado = True
                    break
            if not duplicado:
                dedup.append({"ts": ts, "tipo": tipo, "texto": txt})
        return dedup[-limite:]

    def registrar_inicio_ferramenta(self, call_id: str, nome: str, argumentos: str) -> None:
        if nome == "consultar_memoria_curto_prazo":
            return
        self._chamadas[call_id] = nome
        self.registrar("ACAO", f"{nome}({argumentos})")

    def registrar_fim_ferramenta(self, call_id: str, status: str) -> None:
        nome = self._chamadas.pop(call_id, "")
        if nome:
            self.registrar("RESULTADO", f"{nome} -> {status}")

    def resumo_anexos(self, max_anexos: int = 2, max_chars_por_anexo: int = 2200) -> str:
        itens = list(self._anexos)[-max(1, max_anexos):]
        if not itens:
            return ""
        blocos: list[str] = []
        for ax in itens:
            ts = float(ax.get("ts") or 0.0)
            hora = datetime.fromtimestamp(ts).strftime("%H:%M:%S") if ts > 0 else "--:--:--"
            nomes = ", ".join(ax.get("nomes") or ["anexo"])
            msg = str(ax.get("mensagem") or "").strip()
            analise = str(ax.get("analise") or "").strip()
            if len(analise) > max_chars_por_anexo:
                analise = analise[:max_chars_por_anexo] + "…"
            cabecalho = f"[{hora}] ANEXO ({nomes})"
            if msg:
                cabecalho += f" | Pergunta: {msg}"
            blocos.append(f"{cabecalho}\n{analise}")
        return "\n\n---\n\n".join(blocos)

    def resumo(self, ultimos: int = 20, incluir_anexos: bool = True) -> str:
        eventos = self._mesclar_eventos_com_chat(ultimos=ultimos)
        anexos_txt = self.resumo_anexos() if incluir_anexos else ""
        if not eventos and not anexos_txt:
            return "Memória de curto prazo vazia: nenhuma conversa ou anexo recente encontrado."
        rotulos = {
            "USUARIO": "USUÁRIO",
            "JARVIS": "JARVIS",
            "ACAO": "AÇÃO",
            "RESULTADO": "RESULTADO",
            "ANEXO": "ANEXO",
        }
        partes: list[str] = []
        if eventos:
            linhas = [
                f"[{datetime.fromtimestamp(float(ev['ts'])).strftime('%H:%M:%S') if float(ev['ts']) > 0 else '--:--:--'}] "
                f"{rotulos.get(ev['tipo'], ev['tipo'])}: {ev['texto']}"
                for ev in eventos
            ]
            partes.append("### HISTÓRICO RECENTE (VOZ, CHAT E AÇÕES)\n" + "\n".join(linhas))
        if anexos_txt:
            partes.append("### ÚLTIMAS FOTOS / ARQUIVOS ANALISADOS NO CHAT\n" + anexos_txt)
        return "\n\n".join(partes)

    def gerar_bloco_contexto_boot(
        self,
        max_turnos: int = 16,
        max_anexos: int = 2,
        max_chars: int = 5500,
    ) -> str:
        eventos = [
            ev
            for ev in self._mesclar_eventos_com_chat(ultimos=max_turnos * 2)
            if ev.get("tipo") in ("USUARIO", "JARVIS", "ANEXO")
        ][-max_turnos:]
        anexos_txt = self.resumo_anexos(max_anexos=max_anexos, max_chars_por_anexo=1800)
        if not eventos and not anexos_txt:
            return ""

        cabecalho = (
            "# MEMÓRIA DE CONTEXTO E CURTO PRAZO (CONVERSA E ANEXOS RECENTES)\n"
            "Use estes fatos reais caso o usuário peça para continuar um assunto, pergunte sobre o chat ou sobre uma imagem/arquivo recente:\n"
        )
        bloco_anexos = f"\n[ANEXOS RECENTES DO CHAT]\n{anexos_txt}\n" if anexos_txt else ""
        espaco_turnos = max(600, max_chars - len(cabecalho) - len(bloco_anexos) - 80)

        linhas_turnos: list[str] = []
        acumulado = 0
        for ev in reversed(eventos):
            ts = float(ev.get("ts") or 0.0)
            hora = datetime.fromtimestamp(ts).strftime("%H:%M") if ts > 0 else "--:--"
            rotulo = "USUÁRIO" if ev["tipo"] == "USUARIO" else ("ANEXO" if ev["tipo"] == "ANEXO" else "JARVIS")
            linha = f"- [{hora}] {rotulo}: {str(ev['texto'])[:450]}"
            if acumulado + len(linha) + 1 > espaco_turnos and linhas_turnos:
                break
            linhas_turnos.append(linha)
            acumulado += len(linha) + 1
        linhas_turnos.reverse()

        corpo_turnos = "[ÚLTIMOS TURNOS DA CONVERSA]\n" + "\n".join(linhas_turnos) if linhas_turnos else ""
        resultado = f"{cabecalho}{corpo_turnos}{bloco_anexos}".strip()
        return resultado[:max_chars]


atexit.register(MemoriaCurtoPrazo.flush_todas)


class CacheLimitado:
    """Conjunto de IDs já vistos com capacidade máxima: ao passar do limite, descarta os mais antigos."""

    def __init__(self, capacidade: int = 1500) -> None:
        self.capacidade = capacidade
        self._itens: OrderedDict[str, None] = OrderedDict()

    def add(self, item: str) -> None:
        self._itens[item] = None
        self._itens.move_to_end(item)
        while len(self._itens) > self.capacidade:
            self._itens.popitem(last=False)

    def __contains__(self, item: object) -> bool:
        return item in self._itens

    def __len__(self) -> int:
        return len(self._itens)
