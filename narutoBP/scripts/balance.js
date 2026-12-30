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
// - health_bar_above_players: 1 mostra a barra de vida em cima dos jogadores, 0 esconde.
// - max_health dos modos anda de 4 em 4 a partir do original. Abaixo do original, só desce o que o jogador já evoluiu de vida.
// - Amaterasu: burning_seconds é por quanto tempo o alvo queima; 0 = até ele morrer.
// - roulette: mokuton_chance_percent é a chance, em %, de o elemento Madeira (Mokuton) sair na roleta. 0 = nunca, 100 = sempre.
// - Mokuton, Houbi: cada golpe no domo custa chakra_per_blocked_hit + chakra_per_blocked_damage por ponto de dano que ele tiraria.
// - Rinnegan, Caminho Preta: chakra_absorbed_percent é quanto do custo do jutsu absorvido vira chakra seu (100 = tudo). Rasengan, bijuudama e o Shukaku
//   não têm custo: valem chakra_from_jutsus_without_cost.
// - Rinnegan, Naraka: tap_current_health_damage_percent é a parte da vida ATUAL do alvo que o Rei do Inferno tira. Atributos, olhos, modos e armadura não mudam
//   esse dano. chakra_cost vale no toque e no segurado; held_extra_chakra_cost é o que o segurado (restauração) cobra a mais.
// - Rinnegan, Ningendo: damage_on_low_health vale quando o alvo está com low_health_percent da vida, ou menos.
// - strong_enemies: os jutsus que prendem, puxam ou arremessam funcionam em qualquer inimigo (menos o Kamui), e os fortes cobram chakra a mais.
//   A força é a vida máxima: até counts_above_max_health não cobra nada; acima, + extra_chakra_percent_per_100_health do custo a cada 100 de vida.
//   Mokuryuu e Suirou também crescem com o inimigo: + extra_chakra_percent_per_block_of_size por bloco acima de 2. O total para em max_extra_chakra_percent.
// - Rinnegan, Tengai Shinsei: damage é no centro, embaixo do meteoro, e cai até edge_damage na borda de damage_radius. ninjutsu_increases_damage: 0 = sai exatamente esse número; 1 = ninjutsu e olhos aumentam.
export default {
    "general": {
        "damage_multiplier": 1,
        "punch_damage": 1,
        "regeneration_pause_after_hit_seconds": 10,
        "health_bar_above_players": 1
    },
    "strong_enemies": {
        "counts_above_max_health": 100,
        "extra_chakra_percent_per_100_health": 25,
        "extra_chakra_percent_per_block_of_size": 5,
        "max_extra_chakra_percent": 400
    },
    "attributes": {
        "health_per_level": 4,
        "taijutsu_damage_percent_per_level": 12,
        "taijutsu_increases_jutsus": 0,
        "modes_increase_jutsus": 0,
        "ninjutsu_damage_percent_per_level": 2,
        "ninjutsu_max_level": 40,
        "chakra_per_level": 50,
        "starting_chakra": 100,
        "uzumaki_chakra_bonus_percent": 30,
        "sneaking_chakra_recovery_percent_per_second": 50
    },
    "doujutsu": {
        "sharingan_ninjutsu_percent_per_tomoe": 10,
        "mangekyou_ninjutsu_percent": 40,
        "rinnegan_ninjutsu_percent": 30,
        "rinnegan_taijutsu_percent": 30,
        "rinnegan_resistance_level": 1
    },
    "roulette": {
        "mokuton_chance_percent": 5
    },
    "super_jump": {
        "height_blocks": 8,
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
            "only_cloak_jutsus": 1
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
            "sword_reach": 30,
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
                "damage": 20,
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
                "damage_per_shock": 4,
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
                "chakra_cost": 60,
                "cooldown_seconds": 25,
                "bite_damage": 4,
                "dragon_health": 20,
                "hold_duration_seconds": 8,
                "chase_duration_seconds": 6,
                "speed": 0.75,
                "range": 32,
                "chakra_drain_per_second": 40,
                "drain_percent_against_transformed": 200,
                "damage_per_second_without_chakra": 2,
                "chakra_gain_per_second_from_mobs": 10
            },
            "Kajukai Kourin": {
                "chakra_cost": 70,
                "cooldown_seconds": 30,
                "radius": 9,
                "duration_seconds": 12,
                "range": 20,
                "tree_count": 5,
                "tree_health": 12,
                "pollen_height_blocks": 6,
                "seconds_in_pollen_to_faint": 6,
                "faint_seconds": 2.5,
                "immunity_after_faint_seconds": 4
            },
            "Sashiki no Jutsu": {
                "chakra_cost": 35,
                "cooldown_seconds": 12,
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
        "rinnegan": {
            "Banshou Ten'in": {
                "chakra_cost": 20,
                "cooldown_seconds": 4,
                "damage": 2,
                "range": 28,
                "target_count": 6
            },
            "Shinra Tensei": {
                "chakra_cost": 25,
                "cooldown_seconds": 12,
                "tap_cooldown_seconds": 6,
                "tap_damage": 5,
                "tap_edge_damage": 2,
                "tap_radius": 14,
                "tap_knockback": 5,
                "held_extra_chakra_cost": 15,
                "held_chakra_cost_per_second": 6,
                "held_min_charge_damage": 4,
                "held_full_charge_damage": 10,
                "held_min_charge_radius": 25,
                "held_full_charge_radius": 100
            },
            "Chibaku Tensei": {
                "chakra_cost": 30,
                "cooldown_seconds": 40,
                "range": 40,
                "tap_cooldown_seconds": 12,
                "tap_damage": 5,
                "tap_explosion_radius": 12,
                "held_extra_chakra_cost": 20,
                "held_chakra_cost_per_second": 5,
                "held_trapped_damage_per_second": 0.6,
                "held_min_charge_damage": 4,
                "held_full_charge_damage": 12,
                "held_min_charge_radius": 16,
                "held_full_charge_radius": 60,
                "held_min_charge_crater_radius": 6.4,
                "held_full_charge_crater_radius": 24
            },
            "Fuujutsu Kyuuin (Preta)": {
                "chakra_cost": 20,
                "cooldown_seconds": 15,
                "duration_seconds": 3,
                "radius": 4,
                "chakra_absorbed_percent": 100,
                "chakra_from_jutsus_without_cost": 40
            },
            "Kuroi Bou (Bastões Negros)": {
                "chakra_cost": 25,
                "cooldown_seconds": 8,
                "damage_per_rod": 3,
                "rod_count": 3,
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
                "cooldown_seconds": 120,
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
                "damage_per_burn": 10,
                "burning_seconds": 15,
                "seconds_between_burns": 1,
                "range": 40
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
    "shukaku_boss": {
        "claw_damage": 18,
        "stomp_damage": 20,
        "tail_damage": 14,
        "breath_damage": 18,
        "eruption_damage": 16,
        "bijuudama_damage": 45,
        "bijuudama_barrage_damage": 22,
        "damage_to_interrupt_bijuudama": 30
    }
}
