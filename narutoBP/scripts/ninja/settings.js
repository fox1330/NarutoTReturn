import { tune } from "./loadBalance.js"
import { CHAKRA, CLANS, COMBAT, DOUJUTSU, FORMS, JUTSU_BOOST, MAX_LEVEL, PER_LEVEL } from "./config.js"

// O que não é de um jutsu só e pode ser mudado no balance.js. O de cada jutsu fica no arquivo dele.
tune(["general"], {
    damage_multiplier: [COMBAT, "global", { max: 1000 }],
    punch_damage: [COMBAT, "punch"],
    regeneration_pause_after_hit_seconds: [COMBAT, "regenerationPause", { max: 600 }],
})
tune(["attributes"], {
    health_per_level: [PER_LEVEL, "health", { max: 40 }],
    taijutsu_damage_percent_per_level: [PER_LEVEL, "strength", { max: 300 }],
    taijutsu_increases_jutsus: [JUTSU_BOOST, "taijutsu", { max: 1, integer: true }],
    modes_increase_jutsus: [JUTSU_BOOST, "modes", { max: 1, integer: true }],
    ninjutsu_damage_percent_per_level: [PER_LEVEL, "ninjutsu", { max: 300 }],
    ninjutsu_max_level: [MAX_LEVEL, "ninjutsu", { min: 1, max: 100, integer: true }],
    chakra_per_level: [PER_LEVEL, "chakra", { max: 1000 }],
    starting_chakra: [CHAKRA, "starting", { min: 1, max: 10000 }],
    uzumaki_chakra_bonus_percent: [CLANS.find(clan => clan.id === "uzumaki"), "chakraBonus", { max: 200 }],
    sneaking_chakra_recovery_percent_per_second: [CHAKRA, "recovery", { max: 2000 }],
})
tune(["doujutsu"], {
    sharingan_ninjutsu_percent_per_tomoe: [DOUJUTSU, "ninjutsuPerTomoe", { max: 1000 }],
    mangekyou_ninjutsu_percent: [DOUJUTSU, "mangekyouNinjutsu", { max: 1000 }],
    rinnegan_ninjutsu_percent: [DOUJUTSU, "rinneganNinjutsu", { max: 1000 }],
    rinnegan_taijutsu_percent: [DOUJUTSU, "rinneganTaijutsu", { max: 1000 }],
    rinnegan_resistance_level: [DOUJUTSU, "rinneganResistance", { max: 5, integer: true }],
    sharingan_bonus_kept_with_rinnegan_percent: [DOUJUTSU, "hybridShare", { max: 1000 }],
})
for (const form of FORMS) if (form.id !== "susanoop") tune(["modes", form.name], { // o susanoo perfeito fica em perfectSusanoo.js
    damage_buff_percent: [form, "bonus", { max: 10000 }],
    rasengan_extra_buff_percent: [form, "rasenganBonus", { max: 10000 }],
    max_health: [form, "health", { max: 1000 }],
    health_regeneration_per_second: [form, "regeneration", { max: 1000 }],
    resistance_level: [form, "resistance", { max: 5, integer: true }],
    speed_level: [form, "speed", { min: -6, max: 30, integer: true }],
    jump_level: [form, "jump", { max: 30, integer: true }],
    chakra_cost_per_second: [form, "chakraPerSecond"],
    ...(form.onlyOwnJutsus !== undefined && { only_cloak_jutsus: [form, "onlyOwnJutsus", { max: 1, integer: true }] }),
})
