// Dano, custo, recarga e atributos são mudados em scripts/balance.js, sem mexer aqui: os números deste
// arquivo que também estão lá são os originais, usados se faltar algo lá (ninja/loadBalance.js).

// Para criar outro clã ou elemento: acrescente uma linha e uma fita
// textures/ui/fox/fita_<id>.png no resource pack, e os textos fox.clan.<id> ou fox.element.<id> em texts/*.lang.
// chance (opcional): elemento raro, com essa % de sair na roleta (balance.js, em roulette); os outros dividem o resto por igual
// chakraBonus (opcional): % a mais de chakra máximo, em todos os níveis
export const CLANS = [
    { id: "uchiha", name: "Uchiha", color: "§c" },
    { id: "uzumaki", name: "Uzumaki", color: "§6", chakraBonus: 30 },
]

export const ELEMENTS = [
    { id: "vento", color: "§a" },
    { id: "fogo", color: "§c" },
    { id: "terra", color: "§6" },
    { id: "agua", color: "§b" },
    { id: "raio", color: "§b" },
    { id: "madeira", color: "§2", chance: 16.67 }, // Mokuton: 1 em 6, como os outros
]

// Atributos. "forca" é o Taijutsu: o id antigo continua para ninguém perder os níveis que já tinha.
// dash: quantos por salto (dash.js); super_pulo: a altura (superJump.js). Os dois começam no 0, sem poder usar.
export const MAX_LEVEL = { vida: 20, chakra: 20, forca: 20, ninjutsu: 40, dash: 3, super_pulo: 5 }

// Pontos (points.js) para subir do nível atual para o próximo. Cada nível custa mais, e o último custa o mesmo em todos
export const POINT_COST = { last: 400 }
export const levelCost = (attribute, level) => Math.max(1, Math.round(POINT_COST.last * (level + 1) / MAX_LEVEL[attribute]))

export const PER_LEVEL = {
    health: 4,      // pontos de vida (4 = 2 corações); vem do efeito Vida Extra, que só anda de 4 em 4
    chakra: 50,   // chakra máximo, além do inicial (CHAKRA)
    strength: 12,    // taijutsu: % a mais de dano
    ninjutsu: 2,     // % a mais de dano em todos os jutsus
}
// Os jutsus usam só o dano base e o ninjutsu. 1: o taijutsu, ou o bônus da forma, também aumenta todos eles
export const JUTSU_BOOST = { taijutsu: 0, modes: 0 }

// O que os olhos dão enquanto estão ativos, em % (por cima do que veio dos atributos)
export const DOUJUTSU = { ninjutsuPerTomoe: 10, mangekyouNinjutsu: 40, rinneganNinjutsu: 30, rinneganTaijutsu: 30, rinneganResistance: 1, hybridShare: 100 }

export const CHAKRA = {
    starting: 100, // chakra máximo no nível 0
    recovery: 100, // % do chakra máximo que volta por segundo agachado
}

export const ROULETTE = {
    seconds: 4.5, // igual à duração das animações em ui/fox_telas.json
    slots: 30,     // quantas casas a fita anda
}

// Formas do pergaminho. name é o nome no balance.js (o da tela vem de texts/*.lang). category é a aba e a ordem é a da tela (cada lugar é desenhado em ui/fox_telas.json);
// level marca as formas ligadas por uma seta. O id é o valor de fox:modes no entities/jogador/player.json;
// resistance é o nível do efeito enquanto a forma está ativa; event muda vida e velocidade;
// chakraPerSecond: quanto a forma gasta enquanto ativa (chakra.js).
// speed: nível do efeito Velocidade (+20% cada), ou Lentidão se for negativo. jump: nível do Super Pulo.
// health: vida máxima própria da forma, sem a evoluída (igual à do entities/jogador/player.json; sem ela, 20)
// regeneration: vida curada por segundo enquanto a forma está ativa (2 = 1 coração)
// bonus: % a mais nos golpes de corpo a corpo da forma. rasenganBonus: % a mais no rasengan, só com JUTSU_BOOST.modes em 1
// onlyOwnJutsus: 1 = na forma, a hotbar de jutsus só tem os dela (FORM_JUTSUS); 0 = eles e os escolhidos no pergaminho
// rasengan: tamanho do estouro do rasengan
export const FORMS = [
    { id: "kc_cloak1", category: "cloaks", name: "Kc_cloak 1", color: "§6", bonus: 10, resistance: 1, regeneration: 1, rasengan: 1.4, rasenganBonus: 20, event: "fox:kc_cloak1_stats" },
    { id: "kc_cloak2", category: "cloaks", name: "Kc_cloak 2", color: "§6", bonus: 20, resistance: 1, regeneration: 1.5, rasengan: 1.6, rasenganBonus: 30, health: 30, event: "fox:kc_cloak2_stats" },
    { id: "kc_cloak3", category: "cloaks", name: "Kc_cloak 3", color: "§c", bonus: 35, resistance: 2, regeneration: 2, rasengan: 1.8, rasenganBonus: 40, health: 40, event: "fox:kc_cloak3_stats" },
    { id: "kc_cloak4", category: "cloaks", name: "Kc_cloak 4", color: "§c", bonus: 50, resistance: 2, regeneration: 3, rasengan: 2.2, rasenganBonus: 60, health: 60, onlyOwnJutsus: 1 },
    { id: "kc_cloak5", category: "cloaks", name: "Kc_cloak 5", color: "§c", bonus: 65, resistance: 2, regeneration: 3, rasengan: 2.3, rasenganBonus: 75, health: 100, onlyOwnJutsus: 1 },
    { id: "kc_cloak6", category: "cloaks", name: "Kc_cloak 6", color: "§c", bonus: 90, resistance: 2, regeneration: 3, rasengan: 2.5, rasenganBonus: 95, health: 130, onlyOwnJutsus: 1 },
    { id: "kc_cloak7", category: "cloaks", name: "Kc_cloak 7", color: "§c", bonus: 115, resistance: 2, regeneration: 4, rasengan: 2.7, rasenganBonus: 115, health: 160, onlyOwnJutsus: 1 },
    { id: "susanoot1", category: "modes", level: 1, name: "Susanoo I", color: "§d", bonus: 20, resistance: 3, chakraPerSecond: 20 },
    { id: "susanoo", category: "modes", level: 2, name: "Susanoo", color: "§d", bonus: 30, resistance: 3, chakraPerSecond: 200 },
    { id: "susanoop", category: "modes", name: "Perfect Susanoo", color: "§9", bonus: 50, resistance: 3, chakraPerSecond: 10 }, // perfectSusanoo.js
    { id: "smode", category: "modes", name: "Shukaku", color: "§e", bonus: 25, resistance: 1, health: 25, event: "fox:smode_stats" },
    { id: "kurama_mode", category: "modes", name: "Kurama Mode", color: "§6", bonus: 100, resistance: 2, regeneration: 3, speed: 2, jump: 2, rasengan: 1.8, rasenganBonus: 80, health: 100, event: "fox:kurama_mode_stats" }, // kuramaMode.js
]
for (const form of FORMS) {
    for (const name of ["regeneration", "speed", "jump", "chakraPerSecond", "rasenganBonus"]) form[name] ??= 0
    form.rasengan ??= 1
    form.health ??= 20
    form.gameHealth = form.health // a que o player.json dá; a diferença vem do efeito Vida Extra (playerData.js)
}
// Os mantos com o corpo de fera: mesma transformação, animações e jutsus. Do 5 ao 7, são o 4 com mais caudas, ossos e força
export const BEAST_CLOAKS = ["kc_cloak4", "kc_cloak5", "kc_cloak6", "kc_cloak7"]
// O Kc_cloak 4 de quem soltou o selo no portão (unseal.js): entra no lugar do comum. jutsuBonus: % a mais em qualquer jutsu.
// seconds: quanto dura (0 = até sair do manto). refill: 1 = chega com a vida e o chakra cheios
// climb: segundos em cada manto até subir para o próximo (0 = fica no 4). last: o último manto a que ele chega sozinho.
// Nos mantos 5 a 7, soma-se a isto o que cada um tem a mais que o 4 comum (activeForm, em playerData.js)
export const UNSEALED = {
    ...FORMS.find(form => form.id === "kc_cloak4"), bonus: 150, jutsuBonus: 80, resistance: 3, regeneration: 8, speed: 2, jump: 2,
    health: 120, seconds: 0, refill: 1, rasengan: 2.8, climb: 45, last: 7,
}

// Cores do susanoo perfeito. A posição na lista é o valor de fox:cor na entidade, e a mesma ordem está em
// render_controllers (Array.cores). suffix é o final do nome das partículas sp_* e do ícone forma_susanoop
export const SUSANOO_COLORS = [
    { id: "blue", color: "§9", suffix: "" },
    { id: "cyan", color: "§b", suffix: "_c" },
    { id: "purple", color: "§d", suffix: "_p" },
]

// Itens da tela de personalização, na ordem em que aparecem. O nome fica em texts/*.lang (fox.wear.<id>).
// category é a aba ("clothes", "accessories", "masks" ou "hairs"). part é a propriedade fox:<part> do entities/jogador/player.json:
// itens da mesma part trocam um pelo outro, e os de partes diferentes são usados juntos.
// Para criar um item: 1) uma linha aqui; 2) o id em fox:<part> no entities/jogador/player.json; 3) no resource pack,
// textura, variável e render controller em entity/jogador/player.entity.json e render_controllers/jogador/modos_e_roupas.json
// (copie "piercings" e troque a geometria, se precisar); 4) o ícone textures/ui/fox/item_<id>.png.
export const CUSTOMIZATIONS = [
    { id: "jonin", category: "clothes", part: "roupa" }, // modelo próprio: geometry.roupa_jonin
    { id: "akatsuki", category: "clothes", part: "manto" }, // vai por cima das roupas; geometry.roupa_akatsuki; a saia se mexe em animations/jogador/manto_akatsuki.animation.json
    { id: "traje_obito", category: "clothes", part: "roupa" }, // geometry.roupa_traje_obito; por baixo do manto Akatsuki só aparecem a calça, os pés e as luvas
    { id: "traje_madara", category: "clothes", part: "roupa" }, // geometry.roupa_traje_madara; por baixo do manto Akatsuki a armadura some
    { id: "piercings", category: "accessories", part: "rosto" },
    // bandanas: textures/personalizacao/bandanas/<id>.png; a ordem fica em variable.bandana e controller.render.bandana.
    // Com bandana, o cabelo troca para geometry.cabelo_<id>_bandana (cabelos_bandana.geo.json), que fica apertado por ela
    { id: "konoha", category: "accessories", part: "bandana" },
    { id: "suna", category: "accessories", part: "bandana" },
    { id: "kiri", category: "accessories", part: "bandana" },
    { id: "kumo", category: "accessories", part: "bandana" },
    { id: "iwa", category: "accessories", part: "bandana" },
    // máscaras: geometry.mascara_<id> e textures/personalizacao/mascaras/<id>.png; a ordem fica em variable.mascara e controller.render.mascara
    { id: "guerra", category: "masks", part: "mascara" },
    { id: "tobi", category: "masks", part: "mascara" },
    { id: "obito", category: "masks", part: "mascara" },
    { id: "anbu", category: "masks", part: "mascara" },
    // cabelos: o modelo é geometry.cabelo_<id>, e o ícone de cada cor é textures/ui/fox/cabelo_<id>_<cor>.png
    { id: "espetado", category: "hairs", part: "cabelo" },
    { id: "rebelde", category: "hairs", part: "cabelo" },
    { id: "inclinado", category: "hairs", part: "cabelo" },
    { id: "juba", category: "hairs", part: "cabelo" },
    { id: "liso", category: "hairs", part: "cabelo" },
    { id: "rabo", category: "hairs", part: "cabelo" },
    { id: "curto", category: "hairs", part: "cabelo" },
    { id: "coques", category: "hairs", part: "cabelo" },
    { id: "obito", category: "hairs", part: "cabelo" },
]

// A posição na lista é o número em fox:cor_cabelo e em textures/personalizacao/cabelo/cor<n>.png
// Os nomes ficam em texts/*.lang (fox.hair_color.<n>)
export const HAIR_COLORS = 16

// Jutsus da tela de jutsus e da segunda hotbar. id é o item, sem "fox:"; icon fica em textures/items.
// legendary: dá para segurar o botão, e sobe de nível com menos usos.
// Em cada elemento, a ordem é a de aprender: cada jutsu pede os anteriores (mastery.js)
export const JUTSUS = [
    { id: "fireball_item", element: "fogo", name: "Goukakyuu no Jutsu", icon: "jutsu_goukakyuu" },
    { id: "hosenka_item", element: "fogo", name: "Housenka no Jutsu", icon: "jutsu_housenka" },
    { id: "goukamekkyaku_item", element: "fogo", name: "Gouka Mekkyaku", icon: "jutsu_mekkyaku" },
    { id: "jutsu_daitoppa", element: "vento", name: "Daitoppa", icon: "jutsu_daitoppa" },
    { id: "jutsu_kamaitachi", element: "vento", name: "Daikamaitachi no Jutsu", icon: "jutsu_kamaitachi" },
    { id: "jutsu_shinku", element: "vento", name: "Shinkuu Taigyoku", icon: "jutsu_shinku" },
    { id: "jutsu_doryuheki", element: "terra", name: "Doryuuheki", icon: "jutsu_doryuheki" },
    { id: "jutsu_doryuso", element: "terra", name: "Doryuusou", icon: "jutsu_doryuso" },
    { id: "jutsu_yominuma", element: "terra", name: "Yomi Numa", icon: "jutsu_yominuma" },
    { id: "jutsu_doryudan", element: "terra", name: "Doryuudan", icon: "jutsu_doryudan" },
    { id: "jutsu_doryodango", element: "terra", name: "Doryou Dango", icon: "jutsu_doryodango" },
    { id: "jutsu_zanshu", element: "terra", name: "Shinjuu Zanshu no Jutsu", icon: "jutsu_zanshu" },
    { id: "jutsu_domu", element: "terra", name: "Domu", icon: "jutsu_domu" },
    { id: "jutsu_sando", element: "terra", name: "Sando no Jutsu", icon: "jutsu_sando" },
    { id: "jutsu_teppodama", element: "agua", name: "Teppoudama", icon: "jutsu_teppodama" },
    { id: "jutsu_suiro", element: "agua", name: "Suirou no Jutsu", icon: "jutsu_suiro" },
    { id: "jutsu_suijinheki", element: "agua", name: "Suijinheki", icon: "jutsu_suijinheki" },
    { id: "dragao_agua_item", element: "agua", name: "Suiryuudan no Jutsu", icon: "dragao_agua" },
    { id: "raiton_garra", element: "raio", name: "Chidori", icon: "raiton_garra" },
    { id: "raiton_mare", element: "raio", name: "Chidori Nagashi", icon: "raiton_mare" },
    { id: "raiton_lanca", element: "raio", name: "Gian", icon: "raiton_lanca" },
    { id: "raiton_serpente", element: "raio", name: "Kirin", icon: "raiton_serpente" },
    { id: "mokuton_estaca", element: "madeira", name: "Sashiki no Jutsu", icon: "mokuton_estaca" },
    { id: "mokuton_domo", element: "madeira", name: "Houbi no Jutsu", icon: "mokuton_domo" },
    { id: "mokuton_floresta", element: "madeira", name: "Kajukai Kourin", icon: "mokuton_floresta" },
    { id: "mokuton_dragao", element: "madeira", name: "Mokuryuu no Jutsu", icon: "mokuton_dragao" },
    // só para o jinchuuriki do Shukaku (ninja/jinchuuriki.js)
    { id: "areia_caixao", element: "areia", name: "Sabaku Kyuu / Sabaku Sousou", icon: "areia_caixao" },
    { id: "areia_escudo", element: "areia", name: "Suna no Tate", icon: "areia_escudo" },
    { id: "areia_chuva", element: "areia", name: "Suna Shigure", icon: "areia_chuva" },
    { id: "areia_onda", element: "areia", name: "Ryuusa Bakuryuu / Sabaku Taisou", icon: "areia_onda" },
    { id: "areia_rajada", element: "areia", name: "Mugen Sajin Daitoppa", icon: "areia_rajada" },
    { id: "areia_voo", element: "areia", name: "Sabaku Fuyuu", icon: "areia_voo" },
    { id: "rin_bansho", element: "rinnegan", name: "Banshou Ten'in", icon: "rin_bansho" },
    { id: "rin_shinra", element: "rinnegan", name: "Shinra Tensei", icon: "rin_shinra", legendary: true },
    { id: "rin_chibaku", element: "rinnegan", name: "Chibaku Tensei", icon: "rin_chibaku", legendary: true },
    { id: "rin_preta", element: "rinnegan", name: "Fuujutsu Kyuuin (Preta)", icon: "rin_preta" },
    { id: "rin_bastoes", element: "rinnegan", name: "Kuroi Bou (Bastões Negros)", icon: "rin_bastoes" },
    { id: "rin_ningendo", element: "rinnegan", name: "Kyuukon no Jutsu (Ningendo)", icon: "rin_ningendo" },
    { id: "rin_naraka", element: "rinnegan", name: "Jigokudou (Naraka)", icon: "rin_naraka" },
    { id: "rin_tengai", element: "rinnegan", name: "Tengai Shinsei", icon: "rin_tengai" },
]

// Entram sozinhos na segunda hotbar, sem escolher no pergaminho, enquanto a forma está ativa (forms: valores de fox:modes)
// ou enquanto o olho certo está ativo (eyes: um dos MANGEKYOUS, em playerData.js; tomoes: tantos tomoes, ou qualquer mangekyou).
export const KURAMA_MODE = "kurama_mode" // ninja/kuramaMode.js
export const FORM_JUTSUS = [
    { id: "bijudama_item", forms: BEAST_CLOAKS, name: "Bijuudama", icon: "bijuudama" },
    { id: "manto_barragem", forms: BEAST_CLOAKS, name: "Bijuu Barrage", icon: "manto_barragem" }, // jutsus/bijuuBarrage.js
    { id: "manto_garras", forms: BEAST_CLOAKS, name: "Claw Strike", icon: "manto_garras" }, // jutsus/kcCloak.js
    { id: "manto_braco", forms: BEAST_CLOAKS, name: "Bijuu Chakura Aamu", icon: "manto_braco" },
    { id: "manto_vento", forms: BEAST_CLOAKS, name: "Wind Gust", icon: "manto_vento" },
    { id: "manto_maos", forms: BEAST_CLOAKS, name: "Ground Hands", icon: "manto_maos" },
    { id: "manto_agarrao", forms: BEAST_CLOAKS, name: "Grab and Slam", icon: "manto_agarrao" },
    { id: "kurama_braco", forms: [KURAMA_MODE], name: "Bijuu Chakura Aamu", icon: "kurama_braco" }, // jutsus/kuramaSkills.js
    { id: "kurama_rasenrangan", forms: [KURAMA_MODE], name: "Rasenrangan", icon: "kurama_rasenrangan" },
    { id: "kurama_shunshin", forms: [KURAMA_MODE], name: "Shunshin no Jutsu", icon: "kurama_shunshin" },
    { id: "shukaku_renkuudan", forms: ["smode"], name: "Fuuton: Renkuudan", icon: "shukaku_renkuudan" }, // jutsus/shukakuSkills.js
    { id: "shukaku_hoko", forms: ["smode"], name: "Shukaku no Hoko", icon: "shukaku_hoko" },
    { id: "shukaku_fuuin", forms: ["smode"], name: "Sabaku Soutaisou Fuuin", icon: "shukaku_fuuin" },
    { id: "shukaku_neiri", forms: ["smode"], name: "Tanuki Neiri no Jutsu", icon: "shukaku_neiri" }, // jutsus/tanukiNeiri.js
    { id: "mk_amaterasu", eyes: "sasuke", name: "Amaterasu", icon: "mk_amaterasu" }, // jutsus/mangekyou.js
    { id: "mk_kamui", eyes: "obito", name: "Kamui", icon: "mk_kamui" },
    { id: "sh_genjutsu", tomoes: 3, name: "Genjutsu: Sharingan", icon: "sh_genjutsu" }, // jutsus/genjutsu.js
]

// A superfície da água debaixo de quem anda sobre ela (waterWalk.js, blocks/agua_firme.json)
export const FIRM_WATER = "fox:agua_firme"

// O dano é o mesmo para qualquer alvo: a conta está em ninja/combat.js, e o dano base de cada jutsu, no arquivo dele.
export const COMBAT = {
    global: 1,             // multiplica todo o dano dos jogadores
    punch: 1,              // dano base do golpe comum
    regenerationPause: 10, // segundos sem a regeneração das formas depois de levar dano
}

// Shinra Tensei e Chibaku Tensei segurados arrancam blocos do mundo, sem volta.
// false desliga de vez; dentro do jogo, /gamerule mobgriefing false também desliga.
export const DESTROY_BLOCKS = true
