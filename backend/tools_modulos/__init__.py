"""Mixins modulares de ferramentas da classe Assistant do JARVIS."""

from tools_modulos.clinica_tools import ClinicaOdontoToolsMixin
from tools_modulos.tiktok_tools import TikTokToolsMixin
from tools_modulos.web_cofre_tools import WebCofreToolsMixin
from tools_modulos.whatsapp_pro_tools import WhatsAppProToolsMixin

__all__ = [
    "ClinicaOdontoToolsMixin",
    "TikTokToolsMixin",
    "WebCofreToolsMixin",
    "WhatsAppProToolsMixin",
]
