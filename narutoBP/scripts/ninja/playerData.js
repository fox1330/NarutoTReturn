import * as mc from "@minecraft/server"
import { BEAST_CLOAKS, CHAKRA, CLANS, DOUJUTSU, ELEMENTS, FORMS, JUTSUS, MAX_LEVEL, PER_LEVEL, UNSEALED } from "./config.js"
import { onChange } from "./loadBalance.js"

export const ATTRIBUTES = ["vida", "chakra", "forca", "ninjutsu"]
export const MOVEMENT = ["dash", "super_pulo"] // evoluem do mesmo jeito, na outra aba da tela de atributos
const MAX_DURATION = 20000000

const findById = (list, id) => list.find(option => option.id === id)
export const clanOf = player => findById(CLANS, player.getDynamicProperty("fox:cla"))
export const elementOf = player => findById(ELEMENTS, player.getDynamicProperty("fox:elemento"))
// Quem soltou o selo no portão (unseal.js): fica gravado, e os mantos 4 a 7 dele valem mais
export const isUnsealed = player => player.getDynamicProperty("fox:selo_solto") === true
export const markUnsealed = (player, active) => player.setDynamicProperty("fox:selo_solto", active || undefined)
// Solto, cada manto tem os números do UNSEALED mais a diferença entre ele e o Kc_cloak 4 comum: subir sempre segue o balance.js
const GROWS = ["bonus", "rasenganBonus", "rasengan", "resistance", "regeneration", "speed", "jump", "health", "chakraPerSecond"]
function unsealedForm(id) {
    const cloak = findById(FORMS, id), first = findById(FORMS, "kc_cloak4"), form = { ...UNSEALED, id, gameHealth: cloak.gameHealth }
    for (const name of GROWS) form[name] += cloak[name] - first[name]
    return form
}
/** A forma ativa, com os números que valem para este jogador, ou undefined */
export function activeForm(player) {
    const id = player.getProperty("fox:modes")
    return BEAST_CLOAKS.includes(id) && isUnsealed(player) ? unsealedForm(id) : findById(FORMS, id)
}
export const isBorn = player => player.getDynamicProperty("fox:nasceu") === true

// O inicial de todo mundo e o que foi evoluído, com o % a mais que o clã dá
export const maxChakraOf = (player, level = levelOf(player, "chakra")) => Math.round((CHAKRA.starting + level * PER_LEVEL.chakra) * (1 + (clanOf(player)?.chakraBonus ?? 0) / 100))

export const canUseSharingan = player => clanOf(player)?.id === "uchiha"

// O rinnegan é permanente: fica gravado no jogador, e as propriedades só o mostram nos olhos.
// Com o sharingan ou o mangekyou ligado (fox:doujutsu), ele fica só no olho esquerdo, e valem os dois: fox:olho_rinnegan
export const hasRinnegan = player => player.getDynamicProperty("fox:rinnegan") === true
/** O que fica em fox:doujutsu quando o sharingan está desligado */
export const restingEyes = player => hasRinnegan(player) ? "rinnegan" : "none"
export function showRinnegan(player) {
    player.setProperty("fox:olho_rinnegan", hasRinnegan(player))
    if (!tomoeOf(player) && !mangekyouOf(player)) player.setProperty("fox:doujutsu", restingEyes(player))
}
export function setRinnegan(player, active) {
    player.setDynamicProperty("fox:rinnegan", active ? true : undefined)
    showRinnegan(player)
}

export const SHARINGAN_LEVELS = ["none", "sharingan1", "sharingan2", "sharingan3"] // o índice é o número de tomoe
export const tomoeOf = player => Math.max(0, SHARINGAN_LEVELS.indexOf(String(player.getProperty("fox:doujutsu"))))

// O id do mangekyou nos olhos agora, ou undefined
export const MANGEKYOUS = ["sasuke", "obito", "madara"]
export const mangekyouOf = player => MANGEKYOUS.find(id => player.getProperty("fox:doujutsu") === `mangekyou_${id}`)
export const mangekyouName = id => id[0].toUpperCase() + id.slice(1)

// % a mais que os olhos dão agora em cada atributo
export function eyeBonus(player) {
    const sharingan = mangekyouOf(player) ? DOUJUTSU.mangekyouNinjutsu : tomoeOf(player) * DOUJUTSU.ninjutsuPerTomoe
    if (!hasRinnegan(player)) return { ninjutsu: sharingan, taijutsu: 0 }
    return { ninjutsu: DOUJUTSU.rinneganNinjutsu + sharingan * DOUJUTSU.hybridShare / 100, taijutsu: DOUJUTSU.rinneganTaijutsu }
}

// A marca (tag) permite usar o clã e o elemento em comandos: @a[tag=cla_uchiha], @a[tag=elemento_fogo]
function assign(player, kind, list, id) {
    for (const option of list) player.removeTag(`${kind}_${option.id}`)
    player.setDynamicProperty(`fox:${kind}`, id)
    if (id) player.addTag(`${kind}_${id}`)
}
export function setClan(player, id) {
    assign(player, "cla", CLANS, id)
    if (!canUseSharingan(player)) player.setProperty("fox:doujutsu", restingEyes(player))
}
export const setElement = (player, id) => assign(player, "elemento", ELEMENTS, id)

export const levelOf = (player, attribute) => Math.min(MAX_LEVEL[attribute], Number(player.getDynamicProperty(`fox:nv_${attribute}`) ?? 0))

export function setLevel(player, attribute, level) {
    player.setDynamicProperty(`fox:nv_${attribute}`, Math.max(0, Math.min(MAX_LEVEL[attribute], Math.round(level))))
    applyAttributes(player)
}

// Quem já tinha evoluído no sistema antigo começa com os níveis equivalentes
export function prepareAttributes(player) {
    if (player.getDynamicProperty("fox:nv_forca") === undefined) {
        const strength = ((player.getProperty("fox:statemultiplier") || 1) - 1) / 0.25 // o que cada nível valia nele
        const chakra = ((player.getProperty("fox:chakra_max") || CHAKRA.starting) - CHAKRA.starting) / PER_LEVEL.chakra
        player.setDynamicProperty("fox:nv_vida", 0)
        setLevel(player, "chakra", chakra)
        setLevel(player, "forca", strength)
    }
    // apaga os usos da maestria, que não existe mais
    for (const { id } of JUTSUS) if (player.getDynamicProperty(`fox:mt_${id}`) !== undefined) player.setDynamicProperty(`fox:mt_${id}`, undefined)
    applyAttributes(player)
}

export function applyAttributes(player) {
    player.setProperty("fox:statemultiplier", Math.min(64, 1 + levelOf(player, "forca") * PER_LEVEL.strength / 100))
    player.setProperty("fox:chakra_max", maxChakraOf(player))
    applyHealth(player)
}
onChange(() => {
    for (const player of mc.world.getAllPlayers()) if (player.getDynamicProperty("fox:nv_forca") !== undefined) applyAttributes(player)
})

//-----------------VIDA------------------------//
// A vida evoluída é um efeito (Vida Extra), para somar com a vida própria de cada forma.
// Morrer apaga o efeito, e trocar de forma redefine a vida máxima: nesse caso o efeito continua no jogador, mas sem
// valer nada. Por isso não basta ver se ele existe: a vida máxima de verdade é comparada com a que deveria ser.
// "pm4" é a animação de entrada do manto 4, que usa a vida do manto 3
const formOf = player => player.getProperty("fox:modes") === "pm4" ? findById(FORMS, "kc_cloak3") : activeForm(player)
// A Vida Extra dá 4 pontos por nível do efeito: os da vida evoluída, mais a diferença pedida para a forma no balance.js
const healthSteps = player => {
    const form = formOf(player), extraHealth = form ? form.health - form.gameHealth : 0
    return Math.max(0, Math.min(255, Math.round((levelOf(player, "vida") * PER_LEVEL.health + extraHealth) / 4)))
}
export const maxHealthOf = player => (formOf(player)?.gameHealth ?? 20) + healthSteps(player) * 4

const proportions = new Map() // id do jogador -> { parte, nivel }: parte da vida que ele tinha quando estava tudo certo
const attempts = new Map() // id do jogador -> { chave, vezes }, para não insistir sem fim se o jogo recusar
export function forgetHealth(id) {
    proportions.delete(id)
    attempts.delete(id)
}

export function healthProportion(player) {
    const health = player.getComponent("minecraft:health")
    return proportions.get(player.id)?.part ?? Math.min(1, health.currentValue / health.effectiveMax)
}

// fill: deixa a vida cheia. proporcao (0 a 1): deixa esta parte da vida, para quem acabou de trocar de forma
export function applyHealth(player, fill = false, proportion = undefined) {
    const health = player.getComponent("minecraft:health")
    if (!health || health.currentValue <= 0) return
    const level = healthSteps(player), before = health.currentValue, { id } = player
    const effect = player.getEffect("health_boost")
    const levelMatches = level === 0 ? !effect : effect?.amplifier === level - 1
    const inEffect = health.effectiveMax >= maxHealthOf(player) - 0.5

    let reapply = !levelMatches
    // o efeito foi tirado (leite): não é um nível novo, então a vida volta como estava
    if (!effect && level > 0 && proportions.get(id)?.level === level) proportion ??= healthProportion(player)
    if (levelMatches && !inEffect && level > 0) {
        const key = `${player.getProperty("fox:modes")} ${level} ${health.effectiveMax}`, last = attempts.get(id)
        const times = last?.key === key ? last.times + 1 : 1
        attempts.set(id, { key, times })
        reapply = times <= 3
        // o bônus sumiu sozinho: volta com a mesma parte da vida que o jogador tinha antes
        if (reapply) proportion ??= healthProportion(player)
    }
    if (!reapply && !fill && proportion === undefined) {
        proportions.set(id, { part: Math.min(1, before / health.effectiveMax), level })
        return
    }

    if (reapply) {
        if (effect) player.removeEffect("health_boost")
        if (level > 0) player.addEffect("health_boost", MAX_DURATION, { amplifier: level - 1, showParticles: false })
    }
    // trocar o efeito pode cortar a vida atual; acerta quando a vida máxima nova já estiver valendo
    mc.system.runTimeout(() => {
        if (!player.isValid() || health.currentValue <= 0) return
        const maxHealth = health.effectiveMax
        if (fill) health.setCurrentValue(maxHealth)
        else if (proportion !== undefined) health.setCurrentValue(Math.max(1, Math.min(1, proportion) * maxHealth))
        else if (health.currentValue < Math.min(before, maxHealth)) health.setCurrentValue(Math.min(before, maxHealth))
        proportions.set(id, { part: Math.min(1, health.currentValue / maxHealth), level })
    }, 2)
}
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => forgetHealth(playerId))
