"""Mixins modulares de ferramentas da classe Assistant do JARVIS."""

from tools_modulos.apps_arquivos_tools import AppsArquivosToolsMixin
from tools_modulos.cadernos_workspace_tools import CadernosWorkspaceToolsMixin
from tools_modulos.clinica_tools import ClinicaOdontoToolsMixin
from tools_modulos.dev_antigravity_tools import DevAntigravityToolsMixin
from tools_modulos.favoritos_rotinas_tools import FavoritosRotinasToolsMixin
from tools_modulos.gmail_tools import GmailToolsMixin
from tools_modulos.google_workspace_tools import GoogleWorkspaceToolsMixin
from tools_modulos.hud_navegacao_tools import HudNavegacaoToolsMixin
from tools_modulos.janelas_tools import JanelasToolsMixin
from tools_modulos.pesquisa_aula_tools import PesquisaAulaToolsMixin
from tools_modulos.sistema_midia_tools import SistemaMidiaToolsMixin
from tools_modulos.tiktok_tools import TikTokToolsMixin
from tools_modulos.trader_profit_tools import TraderProfitToolsMixin
from tools_modulos.visao_mouse_teclado_tools import VisaoMouseTecladoToolsMixin
from tools_modulos.web_cofre_tools import WebCofreToolsMixin
from tools_modulos.whatsapp_base_tools import WhatsAppBaseToolsMixin
from tools_modulos.whatsapp_pro_tools import WhatsAppProToolsMixin

__all__ = [
    "AppsArquivosToolsMixin",
    "CadernosWorkspaceToolsMixin",
    "ClinicaOdontoToolsMixin",
    "DevAntigravityToolsMixin",
    "FavoritosRotinasToolsMixin",
    "GmailToolsMixin",
    "GoogleWorkspaceToolsMixin",
    "HudNavegacaoToolsMixin",
    "JanelasToolsMixin",
    "PesquisaAulaToolsMixin",
    "SistemaMidiaToolsMixin",
    "TikTokToolsMixin",
    "TraderProfitToolsMixin",
    "VisaoMouseTecladoToolsMixin",
    "WebCofreToolsMixin",
    "WhatsAppBaseToolsMixin",
    "WhatsAppProToolsMixin",
]
