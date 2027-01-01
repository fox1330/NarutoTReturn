import * as mc from "@minecraft/server"
import { ActionFormData } from "@minecraft/server-ui"
import { MAX_LEVEL, PER_LEVEL, levelCost } from "./config.js"
import { openForms } from "./forms.js"
import { openCustomization } from "./customization.js"
import { canOpenGate, insideGate, prepareGate, toggleGate } from "./sealGate.js"
import { isReleasing } from "./unseal.js"
import { isStruggling } from "./kuramaTrial.js"
import { openJutsus } from "./jutsuScreen.js"
import { ATTRIBUTES, MOVEMENT, applyHealth, maxChakraOf, clanOf, eyeBonus, setLevel, elementOf, isBorn, levelOf } from "./playerData.js"
import { pointsOf, spendPoints } from "./points.js"
import { jumpHeight } from "./superJump.js"
import { msg, t } from "./text.js"
import { setWaterWalking, walksOnWater } from "./waterWalk.js"

// O que cada nível dá. Entre os dois, o que vem dos olhos (sharingan e rinnegan)
const percent = (level, perLevel, eyes) => `+${+(level * perLevel).toFixed(1)}% ${eyes ? `§c+${eyes}% ` : ""}`
const ROWS = {
    vida: level => msg(`§c+${Math.floor(level * PER_LEVEL.health / 4) * 2} `, t("hearts")),
    chakra: (level, player) => msg(`§b${maxChakraOf(player, level)} `, t("max_chakra")),
    forca: (level, player) => msg("§6", percent(level, PER_LEVEL.strength, eyeBonus(player).taijutsu), "§6", t("of_damage")),
    ninjutsu: (level, player) => msg("§d", percent(level, PER_LEVEL.ninjutsu, eyeBonus(player).ninjutsu), "§d", t("in_jutsus")),
    dash: level => level ? msg("§a", t("per_jump", `${level}x`)) : msg("§7", t("not_learned")),
    super_pulo: level => level ? msg("§e", t("blocks_high", +jumpHeight(level).toFixed(1))) : msg("§7", t("not_learned")),
}

// O título (fox:atributos0 ou 1) escolhe a aba em ui/fox_telas.json, e a ordem dos botões é a posição de cada
// informação nela. Na aba de movimento, o lugar 2 é andar sobre a água, e o 3 fica vazio. 0-3 botões de subir, 4-7 nome e nível, 8-11 efeito, 12 jogador, 13 clã, 14 pontos, 15 formas,
// 16 personalizar, 17 jutsus, 18 portão do selo (só aparece, em ui/fox_telas.json, quando tem texto), 19-20 abas
const TABS = [{ id: "main", attributes: ATTRIBUTES }, { id: "movement", attributes: MOVEMENT }]
const PLACES = 4, FIRST_TAB = 19, WATER = MOVEMENT.length
const BAR_STEPS = 20 // desenhos de cada barra dos principais; as de movimento têm um por nível
export async function openAttributes(player, tab = 0) {
    if (!isBorn(player)) return
    const { attributes } = TABS[tab], onMovement = attributes === MOVEMENT
    // o que não é atributo, ou o lugar vazio
    const fill = water => { for (let i = attributes.length; i < PLACES; i++) screen.button(onMovement && i === WATER ? water : "") }
    const screen = new ActionFormData().title(`fox:atributos${tab}`)
    for (const attribute of attributes) {
        const level = levelOf(player, attribute), maxLevel = MAX_LEVEL[attribute]
        const cost = levelCost(attribute, level)
        const text = level >= maxLevel ? msg("§6", t("max")) : msg(pointsOf(player) >= cost ? "§a" : "§c", t("points", cost))
        screen.button(text, `textures/ui/fox/barra_${attribute}_${onMovement ? level : Math.floor(level / maxLevel * BAR_STEPS)}`)
    }
    const onWater = walksOnWater(player)
    fill(t(onWater ? "turn_off" : "turn_on"))
    for (const attribute of attributes) screen.button(msg(t(`attribute.${attribute}`), "  §7", t("level"), ` ${levelOf(player, attribute)}/${MAX_LEVEL[attribute]}`))
    fill(t("attribute.agua"))
    for (const attribute of attributes) screen.button(ROWS[attribute](levelOf(player, attribute), player))
    fill(msg(onWater ? "§b" : "§7", t(onWater ? "on" : "off"), "\n§7", t("water_tip")))
    const clan = clanOf(player), element = elementOf(player)
    screen.button(player.name)
    screen.button(msg(clan?.color ?? "", clan?.name ?? "?", " §8| ", element?.color ?? "", element ? t(`element.${element.id}`) : "?"))
    screen.button(msg(t("your_points"), `: §a${pointsOf(player)}`))
    screen.button(t("ui.forms"))
    screen.button(t("ui.customize"))
    screen.button(t("ui.jutsus"))
    const gate = canOpenGate(player)
    if (gate) prepareGate()
    screen.button(gate ? msg("§6", t(insideGate(player) ? "ui.leave_gate" : "ui.seal_gate")) : "")
    TABS.forEach(({ id }, i) => screen.button(msg(i === tab ? "§e" : "§7", t(`tab.${id}`))))

    const response = await screen.show(player)
    if (response.canceled || !player.isValid()) return
    const attribute = attributes[response.selection]
    if (attribute) rise(player, attribute)
    else if (onMovement && response.selection === WATER) {
        setWaterWalking(player, !onWater)
        player.playSound("random.orb", { pitch: onWater ? 0.8 : 1.2 })
    }
    if (response.selection === 15 && !await openForms(player)) return
    if (response.selection === 16 && !await openCustomization(player)) return
    if (response.selection === 17 && !await openJutsus(player)) return
    if (response.selection === 18) return isReleasing(player) || isStruggling(player) ? undefined : toggleGate(player)
    return openAttributes(player, TABS[response.selection - FIRST_TAB] ? response.selection - FIRST_TAB : tab)
}

function rise(player, attribute) {
    // relê tudo: nível e pontos podem ter mudado com a tela aberta
    const level = levelOf(player, attribute)
    const cost = levelCost(attribute, level)
    if (level >= MAX_LEVEL[attribute] || !spendPoints(player, cost)) {
        player.playSound("note.bass", { pitch: 0.7 })
        return
    }
    setLevel(player, attribute, level + 1)
    player.playSound("random.levelup", { pitch: 1.2 })
}

// Todos os atributos de uma vez, com as barras cheias: /function status_max e /function status_zero
// (ou /scriptevent fox:status_max e fox:status_zero). Os pontos gastos não voltam
const SET_ALL = {
    "fox:status_max": { levelFor: attribute => MAX_LEVEL[attribute], text: () => msg("§a", t("status_max")) },
    "fox:status_zero": { levelFor: () => 0, text: () => msg("§e", t("status_zero")) },
}
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const change = SET_ALL[id]
    if (!change || !(sourceEntity instanceof mc.Player)) return
    for (const attribute of [...ATTRIBUTES, ...MOVEMENT]) setLevel(sourceEntity, attribute, change.levelFor(attribute))
    applyHealth(sourceEntity, true)
    sourceEntity.setProperty("fox:chakra", maxChakraOf(sourceEntity))
    sourceEntity.playSound("random.levelup", { pitch: 1.2 })
    sourceEntity.sendMessage(change.text())
})
