// Dano e atributos de todos os jutsus e modos. É um JSON comum depois de "export default".
//
// Dano, igual para jogador, bicho e chefe:
//   jutsus:         damage x ninjutsu x olhos x damage_multiplier
//   corpo a corpo:  damage x taijutsu x olhos x modo x damage_multiplier (soco e espada do Susanoo)
//   taijutsu: + taijutsu_damage_percent_per_level por nível. Só no corpo a corpo
//   ninjutsu: + ninjutsu_damage_percent_per_level por nível
//   olhos:    + o que o sharingan, o mangekyou ou o rinnegan dão (seção doujutsu)
//   modo:     + damage_buff_percent do modo ativo (e rasengan_extra_buff_percent, no rasengan, se modes_increase_jutsus for 1). Só no corpo a corpo
//   taijutsu_increases_jutsus e modes_increase_jutsus: em 1, o taijutsu ou o modo aumenta também todos os jutsus
//
// - O dano é em pontos de vida: 2 = 1 coração. A armadura e a resistência do alvo descontam depois.
// - Mude só os números, sem aspas. Decimal é com ponto: 2.5. Não mude os nomes.
// - Depois de salvar, digite /reload no chat, ou saia do mundo e entre de novo. O chat avisa se um número não servir.
// - Cuidado com vírgulas, aspas e chaves: se faltar uma, nenhum script do addon liga. O registro do jogo mostra a linha.
// - super_jump: agachar e pular. height_blocks é a altura em blocos.
// - dash: pular de novo no ar. beast_cloak_strength é a força nos mantos 4, 5 e 6.
// - health_bar_above_players: 1 mostra a barra de vida em cima dos jogadores, 0 esconde.
// - max_health dos modos anda de 4 em 4 a partir do original. Abaixo do original, só desce o que o jogador já evoluiu de vida.
// - Amaterasu: damage_per_burn sai sempre exatamente assim: nem ninjutsu, nem armadura mudam. burning_seconds é por quanto tempo o alvo queima; 0 = até ele morrer.
//   hit_distance_from_projectile: a quantos blocos do projétil ele pega fogo nos inimigos. speed: blocos por tick (1 = 20 por segundo).
// - roulette: mokuton_chance_percent é a chance, em %, de o elemento Madeira (Mokuton) sair na roleta. 16.67 = igual aos outros cinco; 0 = nunca; 100 = sempre.
// - Mokuton, Houbi: cada golpe no domo custa chakra_per_blocked_hit + chakra_per_blocked_damage por ponto de dano que ele tiraria.
// - doujutsu: com o Rinnegan num olho e o sharingan ou o mangekyou no outro, os dois valem juntos. sharingan_bonus_kept_with_rinnegan_percent é quanto do
//   aumento do sharingan (ou do mangekyou) se soma ao do Rinnegan: 100 = tudo; 0 = só o do Rinnegan.
// - Sharingan, 1 tomoe: chakra_vision_range é até onde se vê o chakra dos inimigos (0 desliga). sharingan_dodge_percent_per_tomoe é a chance de desviar de
//   flechas e jutsus que voam, para cada tomoe (mangekyou_dodge_percent com o mangekyou), e dodge_wait_seconds, a espera entre um desvio e outro.
// - Sharingan, 2 tomoes: copy_range é de que distância dá para copiar um jutsu visto (0 desliga), e copied_jutsu_lasts_seconds, quanto tempo ele fica guardado.
// - Genjutsu: Sharingan (3 tomoes). No toque, crow_body_ready_seconds é quanto tempo ele espera um golpe, e crow_body_invisible_seconds, quanto tempo some.
// - Genjutsu: Sharingan (3 tomoes). No toque, crow_body_ready_seconds é quanto tempo ele espera um golpe, e crow_body_invisible_seconds, quanto tempo some. Nesse tempo todo ele é invulnerável.
//   Segurado, illusion_seconds é quanto dura a ilusão, illusion_clones, quantas cópias atacam, e clone_damage (1 a 20) e clone_health (de 10 em 10, até 200),
//   a força de cada uma. mob_damage_per_second é o dano em bichos, que ficam parados no lugar em vez de ir para a ilusão.
// - Domu: o corpo fica escuro e duro. resistance_level é a resistência (0 a 4) e taijutsu_bonus_percent, o aumento do soco. Um jutsu de raio quebra o Domu.
// - Rinnegan, Caminho Preta: chakra_absorbed_percent é quanto do custo do jutsu absorvido vira chakra seu (100 = tudo). Rasengan, bijuudama e o Shukaku
//   não têm custo: valem chakra_from_jutsus_without_cost.
// - Rinnegan, Naraka: tap_current_health_damage_percent é a parte da vida ATUAL do alvo que o Rei do Inferno tira. Atributos, olhos, modos e armadura não mudam
//   esse dano. chakra_cost vale no toque e no segurado; held_extra_chakra_cost é o que o segurado (restauração) cobra a mais.
// - Rinnegan, Ningendo: damage_on_low_health vale quando o alvo está com low_health_percent da vida, ou menos.
// - strong_enemies: os jutsus que prendem, puxam ou arremessam funcionam em qualquer inimigo (menos o Kamui), e os fortes cobram chakra a mais.
//   A força é a vida máxima: até counts_above_max_health não cobra nada; acima, + extra_chakra_percent_per_100_health do custo a cada 100 de vida.
//   Mokuryuu e Suirou também crescem com o inimigo: + extra_chakra_percent_per_block_of_size por bloco acima de 2. O total para em max_extra_chakra_percent.
// - Rinnegan, Tengai Shinsei: damage é no centro, embaixo do meteoro, e cai até edge_damage na borda de damage_radius. ninjutsu_increases_damage: 0 = sai exatamente esse número; 1 = ninjutsu e olhos aumentam.
// - jinchuuriki: max_per_world é quantas pessoas podem ter o Shukaku no mundo. shukaku_mode_only_for_jinchuuriki: 1 = só elas usam o modo Shukaku; 0 = todos.
//   Os jutsus de areia (sand) também são só delas. Para testar: /function jinchuuriki e /function tirar_jinchuuriki.
// - shukaku_boss: com exhausted_below_health_percent da vida ele cai exausto, e dá para selá-lo com a chaleira. Se ninguém selar em exhausted_seconds, ele se levanta com
//   health_percent_when_he_gets_up da vida. exhausted_instead_of_dying: 0 = ele morre como antes. Com max_per_world já cheio, ele também morre normalmente.
//   bijuudama_damage é em quem a bijuudama toca; bijuudama_explosion_damage, em quem está dentro da explosão. bijuudama_cooldown_seconds: o tempo entre uma e outra.
//   sand_wave é a onda de areia que empurra todos e repele os jutsus; daitoppa é o sopro.
// - Suna no Tate: cada golpe parado custa chakra_per_blocked_hit + chakra_per_blocked_damage por ponto de dano que ele tiraria.
// - jinchuuriki, Kurama: kurama_max_per_world é quantas pessoas podem ter a Kurama. kc_cloak_only_for_jinchuuriki: 1 = só elas usam os mantos Kc_cloak; 0 = todos.
//   can_have_both_beasts: 1 = a mesma pessoa pode ter o Shukaku e a Kurama. seal_gate_enabled: 0 = tira o botão do Portão do Selo do pergaminho.
//   seal_gate_body_in_world: 1 = o seu corpo fica no mundo enquanto você está no portão; 0 = não fica.
//   Para testar: /function jinchuuriki_kurama e /function tirar_jinchuuriki_kurama.
// - Kongou Fuusa, o cabo de guerra das correntes: a barra começa em bar_start_percent, cada clique soma bar_percent_per_click e ela desce bar_drain_percent_per_second
//   o tempo todo, multiplicado por drain_multiplier_when_she_pulls nos puxões da Kurama. Zerou, as correntes arrebentam; encheu, ela é selada em seconds_to_seal.
//   uzumaki_drain_reduction_percent: quanto a barra desce mais devagar para o clã Uzumaki.
// - kurama_boss: attacks_first: 1 = ela ataca quem chega perto; 0 = só quem bate nela. As opções exhausted são iguais às do shukaku_boss.
//   wind_ é a onda de choque que ela sopra de longe; a espera cai para 80% e 60% nas fases 2 e 3.
//   bijuudama_ é o ataque especial, que sai abaixo de bijuudama_below_health_percent da vida: beam_damage é cada golpe do jato (dois por segundo) e explosion_damage, o estouro do fim.
//   bijuudama_breaks_blocks: 0 = não abre crateras (e nunca abre com a regra mobGriefing desligada). cinematic_camera, impact_flashes e red_sky: 0 desliga a câmera, os clarões e o céu vermelho.
// - Kc_cloak 4, 5 and 6: transformation_knockback é o empurrão do estouro. rise_seconds_from_smaller_cloak: quanto leva para subir de um manto de fera para este.
// - Kc_cloak 6 e 7: release_ é a liberação de energia ao entrar no manto. release_damage é no centro (na borda chega 60%). release_breaks_blocks: 0 = não abre cratera
// - Bijuu Barrage (mantos 4 a 7): damage_per_shot é em quem o tiro toca, e splash_damage, em quem está dentro da explosão dele. speed: blocos por tick
//   (1 = 20 por segundo). spread_degrees: o quanto cada tiro desvia da mira; 0 = todos no mesmo ponto.
// - Kurama Mode: transformation_seconds é quanto o chakra leva para se fechar no corpo até ele acender.
//   must_beat_kurama_at_the_gate: 1 = só tem o modo quem vencer a Kurama no Portão do Selo (agachar e tocar no portão); 0 = basta ter ela selada.
//   gate_fight: ela tem a vida e os golpes do kurama_boss e enfraquece com kurama_weakens_below_health_percent da vida. Depois vem o cabo de guerra pelo chakra, igual ao do
//   Kongou Fuusa. Quem perde volta ao mundo e espera seconds_to_try_again.
// - Jutsus do Kurama Mode: o Bijuu Chakura Aamu puxa o alvo; agachado, arremessa (e dá throw_damage). Rasenrangan: cada Rasengan vai num inimigo, e os que sobram repetem até
//   max_rasengans_per_target. Shunshin: untouchable_seconds é quanto tempo nada o acerta. Negative Emotions Sensing: range 0 desliga.
//   (e nunca abre com a regra mobGriefing desligada). release_outside_camera: 0 = a câmera não sai dos seus olhos. release_red_sky: 0 = o céu não fica vermelho.
// - Jutsus do Shukaku Mode: extra_damage_inside_shukaku_percent é o dano a mais dos jutsus enquanto o Shukaku está no controle (Tanuki Neiri). O Shukaku no Hoko atravessa
//   escudos, armadura e resistência. Sabaku Soutaisou Fuuin: damage_per_layer sai três vezes, e quem está selado não usa jutsus. Tanuki Neiri: shukaku_health é a vida do corpo
//   dele, health_lost_per_head_hit é quanto ele perde quando um golpe comum acerta quem dorme, e attacks_on_its_own: 0 = ele só dá garradas quando você clica.
// - Kc_cloak 4 unsealed: o manto 4 de quem solta o selo no Portão do Selo (tocando no portão). can_unseal_at_the_gate: 0 = não dá para soltar. Com o chakra em zero, ele se destransforma.
//   damage_buff_percent é o corpo a corpo e jutsu_damage_buff_percent, qualquer jutsu. duration_seconds: 0 = dura até você sair do manto.
//   outside_camera_on_return: 1 = ao voltar do portão, a câmera mostra você de fora enquanto o casulo se abre; 0 = continua nos seus olhos.
//   starts_with_full_health_and_chakra: 1 = volta ao mundo com a vida e o chakra cheios.
//   seconds_until_next_cloak: com o selo solto, de quantos em quantos segundos você sobe um manto sozinho (0 = fica no 4). last_cloak: o último a que chega (4 a 7).
//   Nos mantos 5 a 7 do selo solto, estes números somam o que cada manto tem a mais que o Kc_cloak 4 comum.
// - weapons, Gunbai: extra_hit_damage soma direto em cada golpe com o leque na mão, sem aumento nenhum. Ao usar, ele fica erguido por reflect_seconds e devolve os
//   jutsus que chegam pela frente (reflect_angle: 180 = tudo o que vem da frente; 360 = também pelas costas) a até reflect_distance blocos do corpo.
//   reflected_damage_percent: o dano com que o jutsu volta (100 = o mesmo). reflect_cooldown_seconds conta a partir do uso.
// - points: derrotar um inimigo dá points_per_max_health por ponto da vida máxima dele (0.5: zumbi 10, enderman 20), a quem deu o último golpe.
//   wither, ender_dragon, shukaku e kurama têm valor próprio, inteiro para cada um que os feriu; selar vale o mesmo que matar.
//   last_attribute_level_cost é o preço do último nível de qualquer atributo; os anteriores custam proporcionalmente menos.
//   same_enemy_: depois de same_enemy_kills_at_full_value mortes do mesmo tipo em same_enemy_window_seconds, cada uma a mais rende
//   same_enemy_drop_percent_per_kill a menos, até same_enemy_minimum_percent. Para testar: /function pontos.
// - scroll_jutsus: os jutsus que podem sair no sorteio de quem desperta cada elemento (ao nascer e, depois, pelo pergaminho). Para adicionar um, escreva uma linha
//   com o nome dele, igual ao da seção jutsus: "Gian": 1. Para tirar, apague a linha. O número é a chance em relação aos outros: 2 sai duas vezes mais que 1.
//   Prefira jutsus que dão dano: sem acertar inimigos a maestria sobe mais devagar. Com a lista de um elemento vazia, sai o primeiro jutsu dele.
// - mastery: percent_per_jutsu_that_hits é quanto a maestria sobe por jutsu que acerta um monstro ou chefe (uma vez por uso).
//   percent_of_gain_without_hitting é quanto desse ganho vem se ele não acertar ninguém: 50 = metade; 0 = nada.
//   percent_per_jutsu_that_hits_other_elements é o mesmo ganho num elemento que não é o de nascença. Nele o dano começa em other_elements_starting_damage_percent
//   e chega a 100% com a maestria cheia.
// - element_scrolls: awaken_chance_percent é a chance de o pergaminho despertar o elemento. from_ é quantos pergaminhos cada um que feriu o chefe ganha, e
//   _drop_percent, a chance de quem derrotou aquele inimigo ganhar um.
// - ninja_merchant: scroll_price é o preço em pontos; different_scrolls_per_day (1 a 3), quantos elementos ele vende por dia (sem limite de compra).
//   visits_players: 0 = ele não aparece sozinho, só pelo ovo.
// - mastery_needed: a maestria, em %, para aprender o 2º, o 3º... jutsu do elemento (jutsu_2, jutsu_3). O primeiro é o do sorteio.
// - jutsu_prices: quantos pontos custa aprender cada jutsu no pergaminho ninja, depois de a maestria o liberar.
//   Para testar: /function jutsus_max, /function jutsus_zero, /scriptevent fox:maestria 50 e /scriptevent fox:despertar agua.
export default {
    "general": {
        "damage_multiplier": 1,
        "punch_damage": 1,
        "regeneration_pause_after_hit_seconds": 10,
        "health_bar_above_players": 1
    },
    "strong_enemies": {
        "counts_above_max_health": 100,
        "extra_chakra_percent_per_100_health": 50,
        "extra_chakra_percent_per_block_of_size": 5,
        "max_extra_chakra_percent": 400
    },
    "points": {
        "points_per_max_health": 0.5,
        "wither": 1000,
        "ender_dragon": 1000,
        "shukaku": 2000,
        "kurama": 3000,
        "last_attribute_level_cost": 400,
        "same_enemy_kills_at_full_value": 20,
        "same_enemy_window_seconds": 300,
        "same_enemy_drop_percent_per_kill": 10,
        "same_enemy_minimum_percent": 10
    },
    "scroll_jutsus": {
        "katon": {
            "Goukakyuu no Jutsu": 1,
            "Housenka no Jutsu": 1
        },
        "fuuton": {
            "Daitoppa": 1,
            "Daikamaitachi no Jutsu": 1
        },
        "doton": {
            "Doryuusou": 1,
            "Doryuudan": 1
        },
        "suiton": {
            "Teppoudama": 1,
            "Suirou no Jutsu": 1
        },
        "raiton": {
            "Chidori": 1,
            "Chidori Nagashi": 1
        },
        "mokuton": {
            "Sashiki no Jutsu": 1
        }
    },
    "mastery": {
        "percent_per_jutsu_that_hits": 0.5,
        "percent_per_jutsu_that_hits_other_elements": 0.25,
        "percent_of_gain_without_hitting": 50,
        "other_elements_starting_damage_percent": 70
    },
    "element_scrolls": {
        "awaken_chance_percent": 5,
        "from_wither": 1,
        "from_ender_dragon": 1,
        "from_shukaku": 2,
        "from_kurama": 3,
        "evoker_drop_percent": 15,
        "ravager_drop_percent": 15,
        "vindicator_drop_percent": 3,
        "pillager_drop_percent": 1,
        "elder_guardian_drop_percent": 50,
        "warden_drop_percent": 100
    },
    "ninja_merchant": {
        "scroll_price": 250,
        "different_scrolls_per_day": 3,
        "visits_players": 1
    },
    "mastery_needed": {
        "katon": {
            "jutsu_2": 15,
            "jutsu_3": 50
        },
        "fuuton": {
            "jutsu_2": 15,
            "jutsu_3": 50
        },
        "doton": {
            "jutsu_2": 5,
            "jutsu_3": 15,
            "jutsu_4": 25,
            "jutsu_5": 40,
            "jutsu_6": 55,
            "jutsu_7": 70,
            "jutsu_8": 90
        },
        "suiton": {
            "jutsu_2": 10,
            "jutsu_3": 30,
            "jutsu_4": 60
        },
        "raiton": {
            "jutsu_2": 10,
            "jutsu_3": 30,
            "jutsu_4": 60
        },
        "mokuton": {
            "jutsu_2": 10,
            "jutsu_3": 30,
            "jutsu_4": 60
        }
    },
    "jutsu_prices": {
        "katon": {
            "Goukakyuu no Jutsu": 100,
            "Housenka no Jutsu": 200,
            "Gouka Mekkyaku": 800
        },
        "fuuton": {
            "Daitoppa": 100,
            "Daikamaitachi no Jutsu": 250,
            "Shinkuu Taigyoku": 600
        },
        "doton": {
            "Doryuuheki": 100,
            "Doryuusou": 150,
            "Yomi Numa": 250,
            "Doryuudan": 350,
            "Doryou Dango": 450,
            "Shinjuu Zanshu no Jutsu": 500,
            "Domu": 650,
            "Sando no Jutsu": 1200
        },
        "suiton": {
            "Teppoudama": 150,
            "Suirou no Jutsu": 300,
            "Suijinheki": 450,
            "Suiryuudan no Jutsu": 800
        },
        "raiton": {
            "Chidori": 150,
            "Chidori Nagashi": 300,
            "Gian": 450,
            "Kirin": 1000
        },
        "mokuton": {
            "Sashiki no Jutsu": 200,
            "Houbi no Jutsu": 400,
            "Kajukai Kourin": 700,
            "Mokuryuu no Jutsu": 1200
        }
    },
    "attributes": {
        "health_per_level": 10,
        "taijutsu_damage_percent_per_level": 36,
        "taijutsu_increases_jutsus": 0,
        "modes_increase_jutsus": 0,
        "ninjutsu_damage_percent_per_level": 2,
        "ninjutsu_max_level": 40,
        "chakra_per_level": 50,
        "starting_chakra": 100,
        "uzumaki_chakra_bonus_percent": 30,
        "sneaking_chakra_recovery_percent_per_second": 10
    },
    "doujutsu": {
        "sharingan_ninjutsu_percent_per_tomoe": 10,
        "mangekyou_ninjutsu_percent": 40,
        "rinnegan_ninjutsu_percent": 30,
        "rinnegan_taijutsu_percent": 30,
        "rinnegan_resistance_level": 1,
        "sharingan_bonus_kept_with_rinnegan_percent": 100,
        "chakra_vision_range": 24,
        "sharingan_dodge_percent_per_tomoe": 15,
        "mangekyou_dodge_percent": 50,
        "dodge_wait_seconds": 1.5,
        "copy_range": 32,
        "copied_jutsu_lasts_seconds": 120
    },
    "roulette": {
        "mokuton_chance_percent": 16.67
    },
    "super_jump": {
        "height_blocks": 8,
        "level_1_height_blocks": 3,
        "forward_strength": 0.8,
        "chakra_cost": 0,
        "cooldown_seconds": 1
    },
    "modes": {
        "Kc_cloak 1": {
            "damage_buff_percent": 10,
            "rasengan_extra_buff_percent": 20,
            "max_health": 20,
            "health_regeneration_per_second": 1,
            "resistance_level": 1,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0
        },
        "Kc_cloak 2": {
            "damage_buff_percent": 20,
            "rasengan_extra_buff_percent": 30,
            "max_health": 30,
            "health_regeneration_per_second": 1.5,
            "resistance_level": 1,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0
        },
        "Kc_cloak 3": {
            "damage_buff_percent": 35,
            "rasengan_extra_buff_percent": 40,
            "max_health": 40,
            "health_regeneration_per_second": 2,
            "resistance_level": 2,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0
        },
        "Kc_cloak 4": {
            "damage_buff_percent": 55,
            "rasengan_extra_buff_percent": 60,
            "max_health": 80,
            "health_regeneration_per_second": 3,
            "resistance_level": 2,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0,
            "only_cloak_jutsus": 1,
            "transformation_knockback": 4
        },
        "Kc_cloak 5": {
            "damage_buff_percent": 65,
            "rasengan_extra_buff_percent": 75,
            "max_health": 100,
            "health_regeneration_per_second": 3,
            "resistance_level": 2,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0,
            "only_cloak_jutsus": 1,
            "transformation_knockback": 5,
            "rise_seconds_from_smaller_cloak": 3.5
        },
        "Kc_cloak 6": {
            "damage_buff_percent": 90,
            "rasengan_extra_buff_percent": 95,
            "max_health": 130,
            "health_regeneration_per_second": 3,
            "resistance_level": 2,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0,
            "only_cloak_jutsus": 1,
            "rise_seconds_from_smaller_cloak": 4,
            "release_damage": 25,
            "release_radius": 16,
            "release_knockback": 6,
            "release_breaks_blocks": 1,
            "release_crater_depth": 4,
            "release_outside_camera": 1,
            "release_red_sky": 1
        },
        "Kc_cloak 7": {
            "damage_buff_percent": 115,
            "rasengan_extra_buff_percent": 115,
            "max_health": 160,
            "health_regeneration_per_second": 4,
            "resistance_level": 2,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0,
            "only_cloak_jutsus": 1,
            "rise_seconds_from_smaller_cloak": 4.5,
            "release_damage": 32,
            "release_radius": 18,
            "release_knockback": 7,
            "release_breaks_blocks": 1,
            "release_crater_depth": 5,
            "release_outside_camera": 1,
            "release_red_sky": 1
        },
        "Kc_cloak 4 unsealed": {
            "can_unseal_at_the_gate": 1,
            "outside_camera_on_return": 1,
            "damage_buff_percent": 150,
            "jutsu_damage_buff_percent": 80,
            "max_health": 120,
            "health_regeneration_per_second": 8,
            "resistance_level": 3,
            "speed_level": 2,
            "jump_level": 2,
            "chakra_cost_per_second": 0,
            "duration_seconds": 0,
            "starts_with_full_health_and_chakra": 1,
            "seconds_until_next_cloak": 45,
            "last_cloak": 7
        },
        "Susanoo I": {
            "damage_buff_percent": 20,
            "rasengan_extra_buff_percent": 0,
            "max_health": 20,
            "health_regeneration_per_second": 0,
            "resistance_level": 3,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 20
        },
        "Susanoo": {
            "damage_buff_percent": 30,
            "rasengan_extra_buff_percent": 0,
            "max_health": 20,
            "health_regeneration_per_second": 0,
            "resistance_level": 3,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 30
        },
        "Perfect Susanoo": {
            "damage_buff_percent": 50,
            "sword_damage": 4,
            "sword_reach": 15,
            "chakra_cost_per_second": 50,
            "susanoo_health": 300,
            "health_lost_per_head_hit": 10,
            "cooldown_after_breaking_seconds": 15,
            "resistance_level": 3,
            "starting_flight_speed": 0.65,
            "max_flight_speed": 1.5
        },
        "Shukaku": {
            "damage_buff_percent": 25,
            "rasengan_extra_buff_percent": 0,
            "max_health": 25,
            "health_regeneration_per_second": 0,
            "resistance_level": 1,
            "speed_level": 0,
            "jump_level": 0,
            "chakra_cost_per_second": 0
        },

        "Kurama Mode": {
            "damage_buff_percent": 100,
            "rasengan_extra_buff_percent": 80,
            "max_health": 100,
            "health_regeneration_per_second": 3,
            "resistance_level": 2,
            "speed_level": 2,
            "jump_level": 2,
            "chakra_cost_per_second": 0,
            "transformation_seconds": 1.2,
            "must_beat_kurama_at_the_gate": 1,
            "gate_fight": {
                "kurama_weakens_below_health_percent": 50,
                "seconds_to_try_again": 60,
                "bar_start_percent": 35,
                "bar_percent_per_click": 4,
                "bar_drain_percent_per_second": 16,
                "drain_multiplier_when_she_pulls": 2.2,
                "uzumaki_drain_reduction_percent": 30,
                "seconds_to_absorb_her_chakra": 4.5
            }
        }
    },
    "jutsus": {
        "fire": {
            "Goukakyuu no Jutsu": {
                "chakra_cost": 20,
                "cooldown_seconds": 5,
                "damage": 10,
                "splash_damage": 4,
                "explosion_radius": 5,
                "range": 45,
                "speed": 1.3,
                "burning_seconds": 3
            },
            "Housenka no Jutsu": {
                "chakra_cost": 30,
                "cooldown_seconds": 6,
                "damage_per_fireball": 3,
                "fireball_count": 7,
                "range": 28,
                "speed": 0.95,
                "burning_seconds": 2
            },
            "Gouka Mekkyaku": {
                "chakra_cost": 60,
                "cooldown_seconds": 18,
                "damage": 30,
                "ground_fire_damage": 0.6,
                "range": 27,
                "burning_seconds": 4
            }
        },
        "wind": {
            "Daitoppa": {
                "chakra_cost": 25,
                "cooldown_seconds": 4,
                "damage": 5,
                "range": 14,
                "knockback": 5
            },
            "Daikamaitachi no Jutsu": {
                "chakra_cost": 45,
                "cooldown_seconds": 10,
                "damage_per_slash": 3,
                "radius": 3.2,
                "duration_seconds": 4
            },
            "Shinkuu Taigyoku": {
                "chakra_cost": 40,
                "cooldown_seconds": 7,
                "damage": 10,
                "splash_damage": 3,
                "explosion_radius": 3.5,
                "range": 45,
                "speed": 1.5
            }
        },
        "earth": {
            "Doryuuheki": {
                "chakra_cost": 30,
                "cooldown_seconds": 14,
                "width": 7,
                "height": 4,
                "duration_seconds": 12
            },
            "Doryuusou": {
                "chakra_cost": 35,
                "cooldown_seconds": 6,
                "damage": 6,
                "spike_count": 9,
                "radius": 1.6
            },
            "Yomi Numa": {
                "chakra_cost": 45,
                "cooldown_seconds": 14,
                "damage_per_second": 0.9,
                "radius": 5,
                "duration_seconds": 7,
                "range": 24
            },
            "Doryuudan": {
                "chakra_cost": 50,
                "cooldown_seconds": 12,
                "damage_per_bullet": 2.2,
                "bullets_on_tap": 5,
                "bullets_when_held": 18,
                "range": 45,
                "speed": 1.35
            },
            "Doryou Dango": {
                "chakra_cost": 60,
                "cooldown_seconds": 14,
                "damage": 13,
                "radius": 2.2,
                "range": 34,
                "speed": 0.95
            },
            "Shinjuu Zanshu no Jutsu": {
                "chakra_cost": 40,
                "cooldown_seconds": 14,
                "damage": 7,
                "hold_duration_seconds": 4,
                "range": 18
            },
            "Domu": {
                "chakra_cost": 45,
                "cooldown_seconds": 30,
                "duration_seconds": 15,
                "resistance_level": 2,
                "taijutsu_bonus_percent": 30
            },
            "Sando no Jutsu": {
                "chakra_cost": 110,
                "cooldown_seconds": 30,
                "damage": 28,
                "radius": 4,
                "range": 32,
                "size": 2.2,
                "crushed_duration_seconds": 1.3
            }
        },
        "water": {
            "Suiryuudan no Jutsu": {
                "chakra_cost": 50,
                "cooldown_seconds": 8,
                "bite_damage": 3,
                "explosion_damage": 5,
                "summon_damage_around": 1,
                "explosion_radius": 6,
                "range": 60,
                "speed": 1.4
            },
            "Teppoudama": {
                "chakra_cost": 25,
                "cooldown_seconds": 4,
                "damage_per_shot": 4,
                "shot_count": 3,
                "range": 40,
                "speed": 1.9
            },
            "Suirou no Jutsu": {
                "chakra_cost": 50,
                "cooldown_seconds": 15,
                "damage_every_0_9_seconds": 1.1,
                "duration_seconds": 4.5,
                "range": 16
            },
            "Suijinheki": {
                "chakra_cost": 40,
                "cooldown_seconds": 15,
                "damage_per_hit": 0.4,
                "radius": 3.2,
                "duration_seconds": 5
            }
        },
        "lightning": {
            "Chidori": {
                "chakra_cost": 40,
                "cooldown_seconds": 15,
                "damage": 10,
                "hold_duration_seconds": 15,
                "running_speed_level": 2
            },
            "Chidori Nagashi": {
                "chakra_cost": 35,
                "cooldown_seconds": 10,
                "damage_per_shock": 2.5,
                "radius": 7.5,
                "duration_seconds": 2.25,
                "stun_seconds": 1.5
            },
            "Gian": {
                "chakra_cost": 45,
                "cooldown_seconds": 8,
                "damage": 10,
                "chain_damage": 3,
                "chain_count": 3,
                "range": 42
            },
            "Kirin": {
                "chakra_cost": 80,
                "cooldown_seconds": 45,
                "damage": 14,
                "edge_damage": 5,
                "radius": 11,
                "range": 55,
                "stun_seconds": 4
            }
        },
        "wood": {
            "Mokuryuu no Jutsu": {
                "chakra_cost": 100,
                "cooldown_seconds": 25,
                "bite_damage": 12,
                "dragon_health": 200,
                "hold_duration_seconds": 8,
                "chase_duration_seconds": 6,
                "speed": 0.75,
                "range": 32,
                "chakra_drain_per_second": 50,
                "drain_percent_against_transformed": 250,
                "damage_per_second_without_chakra": 30,
                "chakra_gain_per_second_from_mobs": 20
            },
            "Kajukai Kourin": {
                "chakra_cost": 70,
                "cooldown_seconds": 30,
                "radius": 9,
                "duration_seconds": 12,
                "range": 30,
                "tree_count": 8,
                "tree_health": 12,
                "pollen_height_blocks": 6,
                "seconds_in_pollen_to_faint": 3,
                "faint_seconds": 10,
                "immunity_after_faint_seconds": 4
            },
            "Sashiki no Jutsu": {
                "chakra_cost": 35,
                "cooldown_seconds": 8,
                "stake_damage": 3,
                "explosion_damage": 10,
                "explosion_radius": 4,
                "range": 45,
                "speed": 2,
                "stuck_duration_seconds": 10
            },
            "Houbi no Jutsu": {
                "chakra_cost": 30,
                "cooldown_seconds": 14,
                "chakra_per_second": 10,
                "chakra_per_blocked_hit": 8,
                "chakra_per_blocked_damage": 4,
                "push_radius": 2.6
            }
        },
        "sand": {
            "Sabaku Kyuu / Sabaku Sousou": {
                "chakra_cost": 60,
                "cooldown_seconds": 16,
                "grab_damage": 2,
                "crush_damage": 16,
                "hold_duration_seconds": 5,
                "range": 30
            },
            "Suna no Tate": {
                "chakra_cost": 20,
                "cooldown_seconds": 10,
                "chakra_per_second": 6,
                "chakra_per_blocked_hit": 5,
                "chakra_per_blocked_damage": 3
            },
            "Suna Shigure": {
                "chakra_cost": 55,
                "cooldown_seconds": 14,
                "damage_per_clump": 2,
                "clumps": 36,
                "area_radius": 6,
                "clump_radius": 2,
                "duration_seconds": 3.5,
                "range": 45
            },
            "Ryuusa Bakuryuu / Sabaku Taisou": {
                "chakra_cost": 110,
                "cooldown_seconds": 30,
                "wave_damage": 8,
                "funeral_damage": 22,
                "range": 28,
                "speed": 0.55,
                "sections_on_each_side": 3,
                "buried_duration_seconds": 4.5
            },
            "Mugen Sajin Daitoppa": {
                "chakra_cost": 70,
                "cooldown_seconds": 14,
                "damage": 6,
                "radius": 15,
                "knockback": 6,
                "speed": 1.25
            },
            "Sabaku Fuyuu": {
                "chakra_cost": 20,
                "cooldown_seconds": 4,
                "chakra_per_second": 8,
                "max_flight_speed": 0.85
            }
        },
        "rinnegan": {
            "Banshou Ten'in": {
                "chakra_cost": 20,
                "cooldown_seconds": 4,
                "damage": 5,
                "range": 28,
                "target_count": 6
            },
            "Shinra Tensei": {
                "chakra_cost": 300,
                "cooldown_seconds": 120,
                "tap_cooldown_seconds": 6,
                "tap_damage": 10,
                "tap_edge_damage": 2,
                "tap_radius": 14,
                "tap_knockback": 4,
                "held_extra_chakra_cost": 20,
                "held_chakra_cost_per_second": 15,
                "held_min_charge_damage": 5,
                "held_full_charge_damage": 100,
                "held_min_charge_radius": 25,
                "held_full_charge_radius": 100
            },
            "Chibaku Tensei": {
                "chakra_cost": 300,
                "cooldown_seconds": 120,
                "range": 40,
                "tap_cooldown_seconds": 12,
                "tap_damage": 15,
                "tap_explosion_radius": 12,
                "held_extra_chakra_cost": 20,
                "held_chakra_cost_per_second": 5,
                "held_trapped_damage_per_second": 5,
                "held_min_charge_damage": 4,
                "held_full_charge_damage": 30,
                "held_min_charge_radius": 16,
                "held_full_charge_radius": 60,
                "held_min_charge_crater_radius": 6.4,
                "held_full_charge_crater_radius": 24
            },
            "Fuujutsu Kyuuin (Preta)": {
                "chakra_cost": 20,
                "cooldown_seconds": 30,
                "duration_seconds": 3,
                "radius": 4,
                "chakra_absorbed_percent": 100,
                "chakra_from_jutsus_without_cost": 40
            },
            "Kuroi Bou (Bastões Negros)": {
                "chakra_cost": 25,
                "cooldown_seconds": 8,
                "damage_per_rod": 5,
                "rod_count": 5,
                "range": 40,
                "speed": 2.2,
                "pinned_seconds": 3,
                "chakra_recharge_blocked_seconds": 6
            },
            "Kyuukon no Jutsu (Ningendo)": {
                "chakra_cost": 35,
                "cooldown_seconds": 15,
                "damage": 6,
                "damage_on_low_health": 20,
                "low_health_percent": 35,
                "range": 4
            },
            "Jigokudou (Naraka)": {
                "chakra_cost": 60,
                "cooldown_seconds": 30,
                "tap_cooldown_seconds": 25,
                "tap_range": 16,
                "tap_current_health_damage_percent": 50,
                "held_extra_chakra_cost": 120,
                "held_range": 12,
                "held_health_restored_percent": 100
            },
            "Tengai Shinsei": {
                "chakra_cost": 200,
                "cooldown_seconds": 120,
                "damage": 200,
                "edge_damage": 60,
                "damage_radius": 45,
                "meteor_size_blocks": 15,
                "range": 60,
                "fall_seconds": 8,
                "crater_radius": 14,
                "crater_depth": 6,
                "ninjutsu_increases_damage": 0
            }
        },
        "mangekyou": {
            "Amaterasu": {
                "chakra_cost": 300,
                "cooldown_seconds": 30,
                "damage_per_burn": 5,
                "burning_seconds": 15,
                "seconds_between_burns": 1,
                "range": 40,
                "hit_distance_from_projectile": 3,
                "speed": 4
            },
            "Kamui": {
                "chakra_cost": 60,
                "cooldown_seconds": 0,
                "range": 14,
                "suction_seconds": 2.5,
                "damage_to_giants": 15,
                "player_trapped_seconds": 20,
                "intangible_chakra_cost_per_second": 15,
                "intangible_max_seconds": 30,
                "intangible_cooldown_seconds": 0,
                "intangible_wall_blocks": 4,
                "vanish_hold_seconds": 1,
                "vanish_chakra_cost_per_second": 40,
                "vanish_cooldown_seconds": 10,
                "vanish_cross_blocks": 1
            }
        },
        "Kc_cloak 4": {
            "Bijuudama": {
                "cooldown_seconds": 30,
                "cast_seconds": 2,
                "damage": 50,
                "explosion_radius": 20,
                "explode_near_target_distance": 4
            },
            "Claw Strike": {
                "chakra_cost": 12,
                "cooldown_seconds": 4,
                "damage_first_slash": 2,
                "damage_second_slash": 3,
                "damage_third_slash": 3.5,
                "radius": 3
            },
            "Bijuu Chakura Aamu": {
                "chakra_cost": 35,
                "cooldown_seconds": 8,
                "impact_damage": 3,
                "squeeze_damage": 4,
                "squeezes": 1,
                "hold_seconds": 2,
                "range": 32,
                "radius": 2.8,
                "throw_knockback": 2.2,
                "ninjutsu_increases_damage": 1
            },
            "Wind Gust": {
                "chakra_cost": 30,
                "cooldown_seconds": 6,
                "damage": 10,
                "range": 18,
                "knockback": 9,
                "knockback_height": 0.8,
                "ninjutsu_increases_damage": 1
            },
            "Ground Hands": {
                "chakra_cost": 45,
                "cooldown_seconds": 10,
                "damage_per_hand": 7,
                "hands": 8,
                "blocks_between_hands": 2.6,
                "seconds_between_hands": 0.15,
                "hand_radius": 1.6,
                "knockback_height": 0.55,
                "max_hands_per_target": 2,
                "ninjutsu_increases_damage": 1
            },
            "Grab and Slam": {
                "chakra_cost": 50,
                "cooldown_seconds": 12,
                "damage_per_slam": 10,
                "slams": 4,
                "seconds_per_slam": 0.6,
                "range": 18,
                "arm_blocks_per_second": 48,
                "grab_radius": 1.3,
                "slam_distance": 5,
                "slam_height": 4.5,
                "ninjutsu_increases_damage": 1
            },
            "Bijuu Barrage": {
                "chakra_cost": 60,
                "cooldown_seconds": 15,
                "damage_per_shot": 2,
                "splash_damage": 1,
                "explosion_radius": 2.5,
                "shots": 20,
                "seconds_between_shots": 0.1,
                "seconds_to_first_shot": 0.5,
                "speed": 3,
                "range": 64,
                "spread_degrees": 1.2,
                "knockback": 0.5
            }
        },
        "other": {
            "Rasengan vs Chidori": {
                "damage": 4,
                "knockback": 9
            },
            "Rasengan": {
                "cooldown_seconds": 20,
                "damage": 7
            }
        },
        "sharingan": {
            "Genjutsu: Sharingan": {
                "chakra_cost": 30,
                "cooldown_seconds": 20,
                "crow_body_ready_seconds": 10,
                "crow_body_invisible_seconds": 5,
                "illusion_hold_seconds": 1,
                "illusion_extra_chakra_cost": 70,
                "illusion_cooldown_seconds": 45,
                "illusion_range": 18,
                "illusion_seconds": 15,
                "illusion_clones": 8,
                "clone_damage": 3,
                "clone_health": 30,
                "mob_damage_per_second": 2
            }
        },
        "Kurama Mode": {
            "Bijuu Chakura Aamu": {
                "chakra_cost": 30,
                "cooldown_seconds": 4,
                "grab_damage": 8,
                "throw_damage": 6,
                "range": 24,
                "grab_radius": 1.5,
                "arm_blocks_per_second": 64,
                "pull_blocks_per_second": 48,
                "throw_knockback": 3,
                "throw_height": 0.7
            },
            "Rasenrangan": {
                "chakra_cost": 90,
                "cooldown_seconds": 14,
                "damage_per_rasengan": 14,
                "rasengans": 6,
                "range": 14,
                "seconds_to_form": 1,
                "arm_blocks_per_second": 52,
                "explosion_radius": 1.8,
                "knockback": 2.2,
                "max_rasengans_per_target": 3
            },
            "Shunshin no Jutsu": {
                "chakra_cost": 15,
                "cooldown_seconds": 2,
                "range": 16,
                "untouchable_seconds": 0.6
            },
            "Negative Emotions Sensing": {
                "range": 32,
                "max_enemies_shown": 16,
                "player_stays_hostile_seconds": 30
            }
        },
        "Shukaku Mode": {
            "extra_damage_inside_shukaku_percent": 60,
            "Fuuton: Renkuudan": {
                "chakra_cost": 45,
                "cooldown_seconds": 5,
                "damage": 14,
                "splash_damage": 8,
                "explosion_radius": 4.5,
                "range": 50,
                "speed": 1.7,
                "knockback": 2.6
            },
            "Shukaku no Hoko": {
                "chakra_cost": 80,
                "cooldown_seconds": 18,
                "damage": 40,
                "range": 64,
                "speed": 2.8,
                "hit_width": 1.2,
                "max_targets": 5
            },
            "Sabaku Soutaisou Fuuin": {
                "chakra_cost": 90,
                "cooldown_seconds": 25,
                "damage_per_layer": 5,
                "final_damage": 20,
                "sealed_duration_seconds": 7,
                "range": 30
            },
            "Tanuki Neiri no Jutsu": {
                "chakra_cost": 150,
                "cooldown_seconds": 120,
                "duration_seconds": 40,
                "shukaku_health": 400,
                "chakra_per_second": 0,
                "health_lost_per_head_hit": 10,
                "claw_damage": 12,
                "claw_knockback": 3,
                "attacks_on_its_own": 1,
                "own_attack_every_seconds": 2.3,
                "own_attack_range": 24
            }
        }
    },
    "training_dummy": {
        "hit_damage": 4,
        "seconds_between_hits": 1,
        "range": 3.5,
        "fight_back_seconds": 10,
        "only_hits_attackers": 1,
        "seconds_to_reset_total": 5
    },
    "jinchuuriki": {
        "max_per_world": 1,
        "shukaku_mode_only_for_jinchuuriki": 1,
        "kurama_max_per_world": 1,
        "kc_cloak_only_for_jinchuuriki": 1,
        "can_have_both_beasts": 0,
        "seal_gate_enabled": 1,
        "seal_gate_cooldown_seconds": 3,
        "seal_gate_body_in_world": 1,
        "Kongou Fuusa": {
            "chakra_cost": 50,
            "cooldown_seconds": 5,
            "range": 40,
            "bar_start_percent": 35,
            "bar_percent_per_click": 4,
            "bar_drain_percent_per_second": 18,
            "drain_multiplier_when_she_pulls": 2.2,
            "uzumaki_drain_reduction_percent": 30,
            "seconds_to_seal": 5.5
        },
        "Sealing Kettle": {
            "chakra_cost": 50,
            "cooldown_seconds": 2,
            "seconds_to_seal": 5,
            "range": 30
        },
        "Shishou Fuuin": {
            "chakra_cost": 50,
            "cooldown_seconds": 2,
            "seconds_to_seal": 5
        }
    },
    "kurama_boss": {
        "attacks_first": 1,
        "claw_damage": 20,
        "stomp_damage": 20,
        "wind_damage": 18,
        "wind_cooldown_seconds": 8,
        "bijuudama_beam_damage": 30,
        "bijuudama_explosion_damage": 60,
        "bijuudama_below_health_percent": 20,
        "bijuudama_cooldown_seconds": 45,
        "bijuudama_breaks_blocks": 1,
        "bijuudama_cinematic_camera": 1,
        "bijuudama_impact_flashes": 1,
        "bijuudama_red_sky": 1,
        "exhausted_instead_of_dying": 1,
        "exhausted_below_health_percent": 10,
        "exhausted_seconds": 25,
        "health_percent_when_she_gets_up": 35,
        "can_be_hurt_while_exhausted": 0
    },
    "shukaku_boss": {
        "claw_damage": 18,
        "stomp_damage": 20,
        "side_slash_damage": 14,
        "daitoppa_damage": 26,
        "daitoppa_range": 46,
        "daitoppa_knockback": 8,
        "daitoppa_cooldown_seconds": 6,
        "sand_wave_damage": 16,
        "sand_wave_radius": 30,
        "sand_wave_knockback": 7,
        "sand_wave_cooldown_seconds": 8,
        "bijuudama_damage": 300,
        "bijuudama_explosion_damage": 100,
        "bijuudama_explosion_radius": 18,
        "bijuudama_cooldown_seconds": 20,
        "roar_damage": 2,
        "damage_to_interrupt_bijuudama": 30,
        "exhausted_instead_of_dying": 1,
        "exhausted_below_health_percent": 10,
        "exhausted_seconds": 20,
        "health_percent_when_he_gets_up": 35,
        "can_be_hurt_while_exhausted": 0
    },
    "dash": {
        "strength": 3,
        "beast_cloak_strength": 10,
        "upward_strength": 0.5,
        "chakra_cost": 5,
        "cooldown_seconds": 1.5
    },
    "double_jump": {
        "upward_strength": 0.6,
        "chakra_cost": 5
    },
    "weapons": {
        "Gunbai": {
            "extra_hit_damage": 10,
            "reflect_seconds": 1.5,
            "reflect_cooldown_seconds": 4,
            "reflect_distance": 2.5,
            "reflect_angle": 180,
            "reflected_damage_percent": 100
        }
    }
}
