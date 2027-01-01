import * as mc from "@minecraft/server"
import { ActionFormData } from "@minecraft/server-ui"
import { MAX_LEVEL, PER_LEVEL, levelCost } from "./config.js"
import { openForms } from "./forms.js"
import { openCustomization } from "./customization.js"
import { canOpenGate, insideGate, prepareGate, toggleGate } from "./sealGate.js"
import { isReleasing } from "./unseal.js"
import { isStruggling } from "./kuramaTrial.js"
import { openJutsus } from "./jutsuScreen.js"
import { ATTRIBUTES, applyHealth, maxChakraOf, clanOf, eyeBonus, setLevel, elementOf, isBorn, levelOf } from "./playerData.js"
import { msg, t } from "./text.js"

// O que cada nível dá. Entre os dois, o que vem dos olhos (sharingan e rinnegan)
const percent = (level, perLevel, eyes) => `+${+(level * perLevel).toFixed(1)}% ${eyes ? `§c+${eyes}% ` : ""}`
const ROWS = {
    vida: level => msg(`§c+${Math.floor(level * PER_LEVEL.health / 4) * 2} `, t("hearts")),
    chakra: (level, player) => msg(`§b${maxChakraOf(player, level)} `, t("max_chakra")),
    forca: (level, player) => msg("§6", percent(level, PER_LEVEL.strength, eyeBonus(player).taijutsu), "§6", t("of_damage")),
    ninjutsu: (level, player) => msg("§d", percent(level, PER_LEVEL.ninjutsu, eyeBonus(player).ninjutsu), "§d", t("in_jutsus")),
}

// O título escolhe a tela em ui/fox_telas.json, e a ordem dos botões é a posição de cada
// informação nela: 0-3 botões de subir, 4-7 nome e nível, 8-11 efeito, 12 jogador, 13 clã, 14 XP, 15 formas,
// 16 personalizar, 17 jutsus, 18 portão do selo (só aparece, em ui/fox_telas.json, quando tem texto)
const BAR_STEPS = 20 // desenhos de cada barra
export async function openAttributes(player) {
    if (!isBorn(player)) return
    const screen = new ActionFormData().title("fox:atributos")
    for (const attribute of ATTRIBUTES) {
        const level = levelOf(player, attribute), maxLevel = MAX_LEVEL[attribute]
        const cost = levelCost(attribute, level)
        const text = level >= maxLevel ? msg("§6", t("max")) : `${player.level >= cost ? "§a" : "§c"}${cost} XP`
        screen.button(text, `textures/ui/fox/barra_${attribute}_${Math.floor(level / maxLevel * BAR_STEPS)}`)
    }
    for (const attribute of ATTRIBUTES) screen.button(msg(t(`attribute.${attribute}`), "  §7", t("level"), ` ${levelOf(player, attribute)}/${MAX_LEVEL[attribute]}`))
    for (const attribute of ATTRIBUTES) screen.button(ROWS[attribute](levelOf(player, attribute), player))
    const clan = clanOf(player), element = elementOf(player)
    screen.button(player.name)
    screen.button(msg(clan?.color ?? "", clan?.name ?? "?", " §8| ", element?.color ?? "", element ? t(`element.${element.id}`) : "?"))
    screen.button(msg(t("your_xp"), ": §a", t("level"), ` ${player.level}`))
    screen.button(t("ui.forms"))
    screen.button(t("ui.customize"))
    screen.button(t("ui.jutsus"))
    const gate = canOpenGate(player)
    if (gate) prepareGate()
    screen.button(gate ? msg("§6", t(insideGate(player) ? "ui.leave_gate" : "ui.seal_gate")) : "")

    const response = await screen.show(player)
    if (response.canceled || !player.isValid()) return
    const attribute = ATTRIBUTES[response.selection]
    if (attribute) rise(player, attribute)
    if (response.selection === 15 && !await openForms(player)) return
    if (response.selection === 16 && !await openCustomization(player)) return
    if (response.selection === 17 && !await openJutsus(player)) return
    if (response.selection === 18) return isReleasing(player) || isStruggling(player) ? undefined : toggleGate(player)
    return openAttributes(player)
}

function rise(player, attribute) {
    // relê tudo: nível e XP podem ter mudado com a tela aberta
    const level = levelOf(player, attribute)
    const cost = levelCost(attribute, level)
    if (level >= MAX_LEVEL[attribute] || player.level < cost) {
        player.playSound("note.bass", { pitch: 0.7 })
        return
    }
    player.addLevels(-cost)
    setLevel(player, attribute, level + 1)
    player.playSound("random.levelup", { pitch: 1.2 })
}

// Todos os atributos de uma vez, com as barras cheias: /function status_max e /function status_zero
// (ou /scriptevent fox:status_max e fox:status_zero). O XP gasto não volta
const SET_ALL = {
    "fox:status_max": { levelFor: attribute => MAX_LEVEL[attribute], text: () => msg("§a", t("status_max")) },
    "fox:status_zero": { levelFor: () => 0, text: () => msg("§e", t("status_zero")) },
}
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const change = SET_ALL[id]
    if (!change || !(sourceEntity instanceof mc.Player)) return
    for (const attribute of ATTRIBUTES) setLevel(sourceEntity, attribute, change.levelFor(attribute))
    applyHealth(sourceEntity, true)
    sourceEntity.setProperty("fox:chakra", maxChakraOf(sourceEntity))
    sourceEntity.playSound("random.levelup", { pitch: 1.2 })
    sourceEntity.sendMessage(change.text())
})
