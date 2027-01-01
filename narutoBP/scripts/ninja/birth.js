import * as mc from "@minecraft/server"
import { ActionFormData } from "@minecraft/server-ui"
import { CLANS, ELEMENTS, ROULETTE } from "./config.js"
import { clanOf, setClan, setElement, setRinnegan, elementOf, isBorn, prepareAttributes, hasRinnegan } from "./playerData.js"
import { revertForm, isTransformed } from "./forms.js"
import { showTitle } from "./hud.js"
import { tune } from "./loadBalance.js"
import { forgetElement, forgetJutsus } from "./mastery.js"
import { ensureScroll } from "./scroll.js"
import { msg, t } from "./text.js"

const openScreens = new Set()
const nature = element => msg("§f", t("nature"), `: ${element.color}`, t(`element.${element.id}`))
const pickRandom = list => list[Math.floor(Math.random() * list.length)]

// Os que têm chance própria são sorteados antes; se nenhum sair, vem um dos outros, todos com a mesma chance
const RARE = ELEMENTS.filter(element => element.chance !== undefined), COMMON = ELEMENTS.filter(element => element.chance === undefined)
tune(["roulette"], { mokuton_chance_percent: [RARE.find(element => element.id === "madeira"), "chance", { max: 100 }] })
const pickElement = () => RARE.find(element => Math.random() * 100 < element.chance) ?? pickRandom(COMMON)

const reelTexture = option => `textures/ui/fox/fita_${option?.id ?? "oculta"}`

// 0: nada sorteado, 1: clã girando, 2: elemento girando
const stageOf = player => !clanOf(player) ? 0 : !elementOf(player) ? 1 : 2
const BUTTONS = ["birth.spin_clan", "birth.spin_element", "birth.start"]

// Posições na tela (ui/fox_telas.json): 0 botão, 1-2 clã, 3-4 elemento, 5 jogador
function display(player, stage) {
    const clan = clanOf(player), element = elementOf(player)
    return new ActionFormData()
        .title(`fox:nascer${stage}`)
        .button(t(BUTTONS[stage]))
        .button(clan ? clan.color + clan.name : "§8???", reelTexture(clan))
        .button(t(clan ? `clan.${clan.id}` : "birth.clan_hint"))
        .button(element ? msg(element.color, t(`element.${element.id}`)) : "§8???", reelTexture(element))
        .button(t(element ? `element.${element.id}.about` : "birth.element_hint"))
        .button(player.name)
        .show(player)
}

// Um clique a cada casa que passa, no ritmo da animação (ela freia em curva cúbica)
function rouletteSound(player) {
    const scheduled = []
    const at = (seconds, sound, options) => scheduled.push(mc.system.runTimeout(() => {
        if (player.isValid()) player.playSound(sound, options)
    }, Math.max(1, Math.round(seconds * 20))))
    for (let home = 1; home < ROULETTE.slots; home++) {
        at(ROULETTE.seconds * (1 - Math.cbrt(1 - home / ROULETTE.slots)), "random.click", { volume: 0.35, pitch: 1.6 })
    }
    at(ROULETTE.seconds, "random.levelup", { pitch: 0.9 })
    return () => scheduled.forEach(id => mc.system.clearRun(id))
}

export async function beBorn(player) {
    if (isBorn(player) || openScreens.has(player.id)) return
    const id = player.id
    openScreens.add(id)
    try {
        while (player.isValid() && !isBorn(player)) {
            // protege quem está escolhendo; acaba sozinho pouco depois
            player.addEffect("resistance", 600, { amplifier: 4, showParticles: false })
            const stage = stageOf(player)
            const stopSound = stage > 0 ? rouletteSound(player) : () => { }
            const response = await display(player, stage)
            stopSound()
            if (!player.isValid()) return
            if (response.canceled) { // ainda carregando o mundo, ou apertou ESC: abre de novo
                await mc.system.waitTicks(10)
                continue
            }
            if (response.selection !== 0) continue
            // o resultado é salvo antes de girar: sair do mundo não dá outra chance
            if (stage === 0) setClan(player, pickRandom(CLANS).id)
            else if (stage === 1) setElement(player, pickElement().id)
            else complete(player)
        }
    } finally {
        openScreens.delete(id)
    }
}

function complete(player) {
    player.setDynamicProperty("fox:nasceu", true)
    player.removeEffect("resistance")
    prepareAttributes(player)
    ensureScroll(player)
    const clan = clanOf(player), element = elementOf(player)
    showTitle(player, `${clan.color}${clan.name}`, {
        subtitle: nature(element),
        fadeInDuration: 10, stayDuration: 50, fadeOutDuration: 20,
    })
    player.playSound("random.totem", { volume: 0.5, pitch: 1.2 })
}

mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) beBorn(player)
})

// Troca o elemento sem renascer: /scriptevent fox:elemento raio
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
    if (id !== "fox:elemento" || !(sourceEntity instanceof mc.Player)) return
    const element = ELEMENTS.find(option => option.id === message.trim().toLowerCase())
    if (!element) return sourceEntity.sendMessage(msg("§c", t("error.use_one_of", ELEMENTS.map(option => option.id).join(", "))))
    const before = elementOf(sourceEntity)?.id
    if (before && before !== element.id) forgetElement(sourceEntity, before)
    setElement(sourceEntity, element.id)
    sourceEntity.sendMessage(nature(element))
})

// Volta à roleta: /function roleta (ou /scriptevent fox:renascer). Os atributos continuam;
// a forma ativa e o Rinnegan, não: eles dependem do clã que sair. Os jutsus e a maestria também recomeçam
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "fox:renascer" || !(sourceEntity instanceof mc.Player)) return
    if (openScreens.has(sourceEntity.id)) return
    if (isTransformed(sourceEntity)) revertForm(sourceEntity)
    if (hasRinnegan(sourceEntity)) setRinnegan(sourceEntity, false)
    sourceEntity.setProperty("fox:doujutsu", "none")
    sourceEntity.setDynamicProperty("fox:nasceu", undefined)
    setClan(sourceEntity, undefined)
    setElement(sourceEntity, undefined)
    forgetJutsus(sourceEntity)
    beBorn(sourceEntity)
})
