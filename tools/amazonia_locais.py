# -*- coding: utf-8 -*-
"""Locais de referência da Amazônia Legal (municípios-sede bem documentados).

Cada local tem coordenadas do centro urbano/sede municipal e o estado.
As coordenadas são usadas para (a) baixar clima real do NASA POWER,
(b) associar focos de calor do INPE ao local mais próximo e
(c) desenhar as manchas no mapa.

Fonte das coordenadas: IBGE — Malha Municipal 2022 / sedes municipais.
"""

LOCAIS = [
    # Amazonas
    dict(id="manaus", nome="Manaus", uf="AM", lat=-3.1019, lon=-60.0250, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="parintins", nome="Parintins", uf="AM", lat=-2.6283, lon=-56.7358, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="itacoatiara", nome="Itacoatiara", uf="AM", lat=-3.1433, lon=-58.4442, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="manacapuru", nome="Manacapuru", uf="AM", lat=-3.2997, lon=-60.6206, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="coari", nome="Coari", uf="AM", lat=-4.0850, lon=-63.1414, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="tefe", nome="Tefé", uf="AM", lat=-3.3542, lon=-64.7111, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="tabatinga", nome="Tabatinga", uf="AM", lat=-4.2525, lon=-69.9381, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="humaita", nome="Humaitá", uf="AM", lat=-7.5061, lon=-63.0208, bioma="Amazônia", tipo="transicao"),
    dict(id="labrea", nome="Lábrea", uf="AM", lat=-7.2589, lon=-64.7978, bioma="Amazônia", tipo="transicao"),
    dict(id="sao_gabriel", nome="São Gabriel da Cachoeira", uf="AM", lat=-0.1306, lon=-67.0892, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="barcelos", nome="Barcelos", uf="AM", lat=-0.9736, lon=-62.9269, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="novo_aripuana", nome="Novo Aripuanã", uf="AM", lat=-5.1214, lon=-60.3806, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="apui", nome="Apuí", uf="AM", lat=-7.1969, lon=-59.8908, bioma="Amazônia", tipo="transicao"),
    dict(id="maues", nome="Maués", uf="AM", lat=-3.3836, lon=-57.7186, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="borba", nome="Borba", uf="AM", lat=-4.3878, lon=-59.5936, bioma="Amazônia", tipo="floresta_ombrófila"),
    # Pará
    dict(id="belem", nome="Belém", uf="PA", lat=-1.4558, lon=-48.5044, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="santarem", nome="Santarém", uf="PA", lat=-2.4431, lon=-54.7083, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="altamira", nome="Altamira", uf="PA", lat=-3.2033, lon=-52.2064, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="maraba", nome="Marabá", uf="PA", lat=-5.3686, lon=-49.1178, bioma="Amazônia", tipo="transicao"),
    dict(id="paragominas", nome="Paragominas", uf="PA", lat=-2.9956, lon=-47.3528, bioma="Amazônia", tipo="transicao"),
    dict(id="sao_felix_xingu", nome="São Félix do Xingu", uf="PA", lat=-6.6447, lon=-51.9950, bioma="Amazônia", tipo="transicao"),
    dict(id="novo_progresso", nome="Novo Progresso", uf="PA", lat=-7.1258, lon=-55.3819, bioma="Amazônia", tipo="transicao"),
    dict(id="itaituba", nome="Itaituba", uf="PA", lat=-4.2761, lon=-55.9836, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="conceicao_araguaia", nome="Conceição do Araguaia", uf="PA", lat=-8.2642, lon=-49.2650, bioma="Cerrado", tipo="cerrado"),
    dict(id="tucurui", nome="Tucuruí", uf="PA", lat=-3.7658, lon=-49.6728, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="oriximina", nome="Oriximiná", uf="PA", lat=-1.7656, lon=-55.8661, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="jacareacanga", nome="Jacareacanga", uf="PA", lat=-6.2142, lon=-57.7528, bioma="Amazônia", tipo="floresta_ombrófila"),
    # Mato Grosso
    dict(id="sinop", nome="Sinop", uf="MT", lat=-11.8642, lon=-55.5028, bioma="Amazônia", tipo="transicao"),
    dict(id="alta_floresta", nome="Alta Floresta", uf="MT", lat=-9.8756, lon=-56.0861, bioma="Amazônia", tipo="transicao"),
    dict(id="colniza", nome="Colniza", uf="MT", lat=-9.4614, lon=-59.2219, bioma="Amazônia", tipo="transicao"),
    dict(id="cuiaba", nome="Cuiabá", uf="MT", lat=-15.6014, lon=-56.0978, bioma="Cerrado", tipo="cerrado"),
    dict(id="barra_garças", nome="Barra do Garças", uf="MT", lat=-15.8900, lon=-52.2567, bioma="Cerrado", tipo="cerrado"),
    # Rondônia
    dict(id="porto_velho", nome="Porto Velho", uf="RO", lat=-8.7608, lon=-63.8992, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="ji_parana", nome="Ji-Paraná", uf="RO", lat=-10.8775, lon=-61.9519, bioma="Amazônia", tipo="transicao"),
    dict(id="vilhena", nome="Vilhena", uf="RO", lat=-12.7406, lon=-60.1458, bioma="Amazônia", tipo="transicao"),
    dict(id="guajara_mirim", nome="Guajará-Mirim", uf="RO", lat=-10.7828, lon=-65.3394, bioma="Amazônia", tipo="floresta_ombrófila"),
    # Roraima
    dict(id="boa_vista", nome="Boa Vista", uf="RR", lat=2.8197, lon=-60.6733, bioma="Amazônia", tipo="savana"),
    dict(id="rorainopolis", nome="Rorainópolis", uf="RR", lat=0.9450, lon=-60.4236, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="caracarai", nome="Caracaraí", uf="RR", lat=1.8158, lon=-61.1278, bioma="Amazônia", tipo="floresta_ombrófila"),
    # Acre
    dict(id="rio_branco", nome="Rio Branco", uf="AC", lat=-9.9747, lon=-67.8100, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="cruzeiro_sul", nome="Cruzeiro do Sul", uf="AC", lat=-7.6306, lon=-72.6703, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="tarauaca", nome="Tarauacá", uf="AC", lat=-8.1614, lon=-70.7656, bioma="Amazônia", tipo="floresta_ombrófila"),
    # Amapá
    dict(id="macapa", nome="Macapá", uf="AP", lat=0.0349, lon=-51.0694, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="oiapoque", nome="Oiapoque", uf="AP", lat=3.8428, lon=-51.8350, bioma="Amazônia", tipo="floresta_ombrófila"),
    dict(id="laranjal_jari", nome="Laranjal do Jari", uf="AP", lat=-0.8044, lon=-52.4531, bioma="Amazônia", tipo="floresta_ombrófila"),
    # Maranhão (pré-Amazônia)
    dict(id="imperatriz", nome="Imperatriz", uf="MA", lat=-5.5261, lon=-47.4919, bioma="Amazônia", tipo="transicao"),
    dict(id="acailandia", nome="Açailândia", uf="MA", lat=-4.9469, lon=-47.5050, bioma="Amazônia", tipo="transicao"),
    dict(id="balsas", nome="Balsas", uf="MA", lat=-7.5325, lon=-46.0356, bioma="Cerrado", tipo="cerrado"),
    # Tocantins (pré-Amazônia)
    dict(id="araguaina", nome="Araguaína", uf="TO", lat=-7.1911, lon=-48.2072, bioma="Amazônia", tipo="transicao"),
    dict(id="palmas", nome="Palmas", uf="TO", lat=-10.2491, lon=-48.3244, bioma="Cerrado", tipo="cerrado"),
    dict(id="gurupi", nome="Gurupi", uf="TO", lat=-11.7292, lon=-49.0686, bioma="Cerrado", tipo="cerrado"),
]
