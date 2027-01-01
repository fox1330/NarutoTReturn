import * as mc from "@minecraft/server"
import { ActionFormData } from "@minecraft/server-ui"
import { KURAMA, canUseKcCloak, canUseShukakuMode, onFreed } from "./jinchuuriki.js"
import { regenerationPaused } from "./combat.js"
import { BEAST_CLOAKS, DOUJUTSU, FORMS, KURAMA_MODE } from "./config.js"
import { domuResistance } from "./domu.js"
import { activeForm, MANGEKYOUS, SHARINGAN_LEVELS, applyHealth, setRinnegan, canUseSharingan, eyeBonus, healthProportion, hasRinnegan, mangekyouName, mangekyouOf, restingEyes, showRinnegan, tomoeOf } from "./playerData.js"
import { justLeft, susanooColorOf, endSusanoo, summonSusanoo, switchSusanooColor } from "./perfectSusanoo.js"
import { isRising } from "./rising.js"
import { cancelTransformation, transformKcCloak4 } from "../transformation.js"
import { shukakuBody } from "./shukakuBody.js"
import { surge } from "./cloakEffects.js"
import { awakenKurama, hasKuramaMode } from "./kuramaMode.js"
import { msg, t } from "./text.js"

// A forma escolhida fica em fox:pre_modes e a forma ativa em fox:modes
const SUSANOO_ENTRANCE = 35 // ticks da animação de despertar (psusanoo)

export const selectedForm = player => FORMS.find(form => form.id === player.getProperty("fox:pre_modes"))
export const isTransformed = player => player.getProperty("fox:modes") !== "none"

// O modo Shukaku é de quem tem ele selado no corpo; os mantos e o modo Kurama, de quem tem a Kurama
const isCloakForm = id => id.startsWith("kc_cloak") || id === "pm4"
const isKuramaForm = id => isCloakForm(id) || id === KURAMA_MODE
const cloakLevel = id => Number(/^kc_cloak(\d)$/.exec(id)?.[1] ?? 0) // 0 = não é um manto
// O modo Kurama ainda precisa ser ganho dela, dentro do portão do selo (kuramaTrial.js). Vale para sempre
const allowedForm = (player, form) => form.id === "smode" ? canUseShukakuMode(player)
    : !isKuramaForm(form.id) || canUseKcCloak(player) && (form.id !== KURAMA_MODE || hasKuramaMode(player))
const neededFor = (player, form) => t(form.id === "smode" ? "needs_jinchuuriki" : form.id === KURAMA_MODE && canUseKcCloak(player) ? "needs_kurama_chakra" : "needs_jinchuuriki_kurama")
onFreed(player => { if (player.getProperty("fox:modes") === "smode" && canUseShukakuMode(player) === false) revertForm(player) })
KURAMA.onFreed(player => { if (isKuramaForm(player.getProperty("fox:modes")) && !canUseKcCloak(player)) revertForm(player) })

//-----------------TELA------------------------//
const TABS = [
    { id: "cloaks" },
    { id: "modes" },
    { id: "doujutsus" },
]

// Cada aba é um desenho em ui/fox_telas.json, escolhido pelo título fox:formas0, 1 ou 2.
// Posições dos botões: 0-2 abas, 3 voltar, 4 jogador, 5 escolhida, 6 dica e, a partir do 7,
// um par por cartão da aba: o cartão e a moldura de selecionado
const BACK = TABS.length
const CARDS = TABS.length + 4

const BEAST_MODES = ["smode", KURAMA_MODE] // os dois cartões pequenos embaixo de BIJUU

// { texto, imagem, moldura, ligado, usar }
function formCard(player, form) {
    if (!allowedForm(player, form)) return {
        text: msg("§8", t(`form.${form.id}`), "\n§8", neededFor(player, form)),
        image: `forma_${form.id}_bloqueado`, frame: isCloakForm(form.id) ? "marca_manto" : BEAST_MODES.includes(form.id) ? "marca_nivel" : "marca_larga", enabled: false, use: () => player.playSound("note.bass", { pitch: 0.7 }),
    }
    const level = form.level ? ["§7", t("attribute.forca"), ` +${form.bonus}%`] : undefined
    const isCloak = form.category === "cloaks", isBeast = BEAST_MODES.includes(form.id), chosenForm = form === selectedForm(player)
    // o susanoo perfeito tem cores: com ele já escolhido, cada clique passa para a próxima
    const tone = form.id === "susanoop" ? susanooColorOf(player) : undefined
    const colors = tone && chosenForm ? [tone.color, t(`color.${tone.id}`), " §7", t("click_color")] : undefined
    return {
        text: msg(tone?.color ?? form.color, t(`form.${form.id}`), "\n",
            ...colors ?? level ?? ["§7", t("attribute.forca"), ` +${form.bonus}%${isCloak || isBeast ? "\n" : "   "}§7`, t("resist"), ` ${form.resistance}`]),
        image: `forma_${form.id}${tone?.suffix ?? ""}`,
        frame: isCloak ? "marca_manto" : form.level || isBeast ? "marca_nivel" : "marca_larga",
        enabled: chosenForm,
        use() {
            if (tone && chosenForm) switchSusanooColor(player)
            player.setProperty("fox:pre_modes", form.id)
            player.playSound("random.orb", { pitch: 0.8 })
        },
    }
}

function sharinganCard(player) {
    const allowed = canUseSharingan(player), tomoe = tomoeOf(player), mangekyou = mangekyouOf(player), hybrid = hasRinnegan(player) ? " §d+ Rinnegan" : ""
    const state = !allowed ? ["§8", t("sharingan.uchiha_only")]
        : tomoe || mangekyou ? [`§a${mangekyou ? mangekyouName(mangekyou) : `${tomoe} tomoe`}${hybrid || " "} §d+${eyeBonus(player).ninjutsu}% `, t("attribute.ninjutsu"), "\n§7", t("click_change")] : ["§7", t("disabled"), "\n§7", t("click_awaken")]
    return {
        text: msg(allowed ? "§c" : "§8", mangekyou ? "Mangekyou Sharingan\n" : "Sharingan\n", ...state),
        image: mangekyou ? `mangekyou_${mangekyou}` : `sharingan_${allowed ? tomoe || 1 : "bloqueado"}`,
        frame: "marca_olho", enabled: allowed && (tomoe > 0 || mangekyou !== undefined), use: () => advanceSharingan(player),
    }
}

function mangekyouCard(player, id) {
    const allowed = canUseSharingan(player), active = mangekyouOf(player) === id
    return {
        text: allowed ? msg("§c", mangekyouName(id), `\n§d+${DOUJUTSU.mangekyouNinjutsu}%`) : msg("§8", mangekyouName(id), "\nUchiha"),
        image: `mangekyou_mini_${id}${allowed ? "" : "_bloqueado"}`,
        frame: "marca_mangekyou", enabled: active, use: () => switchMangekyou(player, id),
    }
}

function rinneganCard(player, confirming) {
    const active = hasRinnegan(player)
    return {
        text: msg("§dRinnegan\n", ...active ? ["§a", t("rinnegan.forever"), `\n§d+${eyeBonus(player).ninjutsu}% `, t("attribute.ninjutsu"), `  §6+${eyeBonus(player).taijutsu}% `, t("attribute.forca")]
            : confirming ? ["§e", t("rinnegan.sure"), "\n§e", t("rinnegan.click_again")] : ["§7", t("disabled"), "\n§7", t("rinnegan.permanent")]),
        image: "rinnegan", frame: "marca_olho", enabled: active,
        // o primeiro clique só pede a confirmação
        use() {
            if (active) return player.playSound("note.bass", { pitch: 0.7 })
            if (!confirming) {
                player.playSound("random.click")
                return true
            }
            setRinnegan(player, true)
            player.playSound("random.totem", { volume: 0.6, pitch: 0.7 })
        },
    }
}

// Devolve true quando o jogador quer voltar aos atributos
export async function openForms(player) {
    let tab = Math.max(0, TABS.findIndex(({ id }) => id === selectedForm(player)?.category))
    let confirming = false
    while (player.isValid()) {
        const chosenForm = selectedForm(player)
        const cards = TABS[tab].id === "doujutsus"
            ? [sharinganCard(player), ...MANGEKYOUS.map(id => mangekyouCard(player, id)), rinneganCard(player, confirming)]
            : FORMS.filter(form => form.category === TABS[tab].id).map(form => formCard(player, form))
        const screen = new ActionFormData().title(`fox:formas${tab}`)
        TABS.forEach(({ id }, i) => screen.button(msg(i === tab ? "§e" : "§7", t(`tab.${id}`))))
        screen.button(t("ui.attributes"))
        screen.button(player.name)
        screen.button(chosenForm ? msg(chosenForm.color, t(`form.${chosenForm.id}`)) : msg("§8", t("no_form")))
        screen.button(msg("§e", t("sneak_use"), "\n§f", t("transform")))
        for (const { text, image, frame, enabled } of cards) {
            screen.button(text, `textures/ui/fox/${image}`)
            screen.button("", `textures/ui/fox/${enabled ? frame : "vazio"}`)
        }

        const { canceled, selection } = await screen.show(player)
        if (canceled || selection === undefined || !player.isValid()) return false
        if (selection === BACK) return true
        const card = cards[(selection - CARDS) / 2]
        confirming = card?.use() === true
        // setProperty só vale no tick seguinte: sem esperar, a tela abriria com a escolha anterior marcada
        if (card) await mc.system.waitTicks(1)
        if (selection < TABS.length) tab = selection
    }
    return false
}

// Tela do susanoo perfeito (título fox:susanoo): 0 destransformar, 1 abrir o pergaminho, 2 jogador
const screenOpen = new Set()
export async function openSusanoo(player, openScroll) {
    const { id } = player
    if (screenOpen.has(id)) return // segurar o botão não pode empilhar telas
    screenOpen.add(id)
    let choice
    try {
        const { selection } = await new ActionFormData().title("fox:susanoo").button(t("ui.revert")).button(t("ui.open_scroll")).button(player.name).show(player)
        choice = selection
    } finally {
        screenOpen.delete(id)
    }
    if (!player.isValid()) return
    if (choice === 0 && player.getProperty("fox:modes") === "susanoop") revertForm(player)
    if (choice === 1) return openScroll()
}

// Reserva, se a tela não abrir: /scriptevent fox:destransformar
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id === "fox:destransformar" && sourceEntity instanceof mc.Player && isTransformed(sourceEntity)) revertForm(sourceEntity)
})

//-----------------DOUJUTSUS------------------------//
// Cada clique passa ao próximo nível: 1, 2, 3 tomoe e desligado. Com o mangekyou ativo, volta para os 3 tomoe.
// Quem tem o rinnegan fica com ele no olho esquerdo; desligar o sharingan devolve o rinnegan aos dois
// Só muda os olhos, então funciona junto com qualquer forma
// Cada tomoe soma uma habilidade às do anterior; quem confere o nível é o arquivo de cada uma:
// dodge.js e perception.js (1), sharinganCopy.js (2) e jutsus/genjutsu.js (3)
const SHARINGAN_SKILLS = [["vision", 1], ["dodge", 1], ["copy", 2], ["genjutsu", 3]]
function showSharinganSkills(player, tomoe) {
    const names = SHARINGAN_SKILLS.filter(([, needed]) => tomoe >= needed).map(([id]) => t(`sharingan.skill.${id}`))
    player.onScreenDisplay.setActionBar(msg("§c", t("sharingan.skills", tomoe), "§f ", ...names.flatMap((name, i) => i ? [" + ", name] : [name])))
}

function advanceSharingan(player) {
    if (!canUseSharingan(player)) {
        player.playSound("note.bass", { pitch: 0.7 })
        return
    }
    const tomoe = mangekyouOf(player) ? 3 : (tomoeOf(player) + 1) % SHARINGAN_LEVELS.length
    player.setProperty("fox:doujutsu", tomoe ? SHARINGAN_LEVELS[tomoe] : restingEyes(player))
    player.playSound("random.orb", { pitch: tomoe ? 0.5 + tomoe * 0.15 : 1.2 })
    if (tomoe) showSharinganSkills(player, tomoe)
}

// Clicar no que já está ativo volta para os 3 tomoe
function switchMangekyou(player, id) {
    if (!canUseSharingan(player)) {
        player.playSound("note.bass", { pitch: 0.7 })
        return
    }
    if (mangekyouOf(player) === id) return advanceSharingan(player)
    player.setProperty("fox:doujutsu", `mangekyou_${id}`)
    player.playSound("beacon.power", { volume: 0.6, pitch: 1.5 })
}

// Única forma de tirar o rinnegan: /scriptevent fox:tirar_rinnegan
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "fox:tirar_rinnegan" || !(sourceEntity instanceof mc.Player)) return
    const had = hasRinnegan(sourceEntity)
    if (had) setRinnegan(sourceEntity, false)
    sourceEntity.sendMessage(msg("§d", t(had ? "rinnegan.removed" : "rinnegan.none")))
})

//-----------------TRANSFORMAÇÃO------------------------//
// Mudar de forma troca a vida máxima e encheria a vida; mantém a mesma proporção de antes
function keepHealth(player) {
    const proportion = healthProportion(player)
    mc.system.runTimeout(() => { if (player.isValid()) applyHealth(player, false, proportion) }, 2)
}

export function revertForm(player) {
    cancelTransformation(player)
    endSusanoo(player)
    keepHealth(player)
    player.triggerEvent("fox:normal")
    player.setProperty("fox:modes", "none")
    player.playSound("random.fizz", { pitch: 0.7 })
}

// Entre os mantos 1 a 3 o corpo é o mesmo: troca na hora, e as caudas novas crescem (animation.mantos.caudas_nascem)
function growCloak(player, form) {
    keepHealth(player)
    player.triggerEvent(form.event)
    player.setProperty("fox:modes", form.id)
    surge(player)
}

export function enterKuramaMode(player) {
    awakenKurama(player, () => {
        keepHealth(player)
        player.triggerEvent(FORMS.find(({ id }) => id === KURAMA_MODE).event)
        player.setProperty("fox:modes", KURAMA_MODE)
    })
}

export function toggleForm(player) {
    // no meio da animação de um manto ou do susanoo, trocar misturaria os dois estados
    const body = shukakuBody(player)
    if (body) return body.wake() // dormindo na cabeça do Shukaku, destransformar é acordar
    if (justLeft(player)) return // o mesmo aperto que desfez o susanoo perfeito não pode invocá-lo de novo
    const modeId = player.getProperty("fox:modes")
    if (modeId === "psusanoo" || isRising(player)) return
    const form = selectedForm(player)
    // com um manto maior escolhido no pergaminho, sobe direto para ele; senão, destransforma
    const climbs = cloakLevel(modeId) > 0 && cloakLevel(form?.id) > cloakLevel(modeId) && allowedForm(player, form)
    if (isTransformed(player) && !climbs) return revertForm(player)

    if (!form) return player.onScreenDisplay.setActionBar(msg("§e", t("error.pick_form")))
    if (!allowedForm(player, form)) return player.onScreenDisplay.setActionBar(msg("§c", neededFor(player, form)))
    if (form.chakraPerSecond > 0 && player.getProperty("fox:chakra") <= 0) return player.onScreenDisplay.setActionBar(msg("§c", t("error.no_chakra_form")))
    if (BEAST_CLOAKS.includes(form.id)) return transformKcCloak4(player, form.id)
    if (climbs) return growCloak(player, form)

    if (form.id === KURAMA_MODE) return enterKuramaMode(player)

    if (form.id === "susanoop" && !summonSusanoo(player, () => revertForm(player))) return

    if (form.event) {
        keepHealth(player)
        player.triggerEvent(form.event)
    }
    player.setProperty("fox:modes", form.id === "susanoo" ? "psusanoo" : form.id)
    if (form.id === "susanoo") mc.system.runTimeout(() => {
        if (player.isValid() && player.getProperty("fox:modes") === "psusanoo") player.setProperty("fox:modes", "susanoo")
    }, SUSANOO_ENTRANCE)
}

// Sair do mundo durante o despertar do susanoo não pode deixar o jogador preso nele
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (player.getProperty("fox:modes") === "psusanoo") player.setProperty("fox:modes", "susanoo")
    // a entidade não volta com o jogador, nem depois de morrer
    if (player.getProperty("fox:modes") === "susanoop") revertForm(player)
    // o rinnegan continua depois de morrer ou sair do mundo
    showRinnegan(player)
})

//-----------------EFEITOS DA FORMA------------------------//
// Resistência, velocidade e pulo seguem a forma ativa (fox:modes), então somem por qualquer motivo que a desligue, como falta de chakra
const DURATION = 400 // renovada na metade; se algo falhar, o efeito acaba sozinho em 20 s
const EFFECTS = { // nível de cada um na forma
    // a do rinnegan vale mesmo sem forma; com as duas, fica a maior
    resistance: (form, player) => Math.max(form?.resistance ?? 0, hasRinnegan(player) ? DOUJUTSU.rinneganResistance : 0, domuResistance(player)),
    speed: form => Math.max(0, form?.speed ?? 0),
    slowness: form => Math.max(0, -(form?.speed ?? 0)),
    jump_boost: form => form?.jump ?? 0,
}
const appliedEffects = new Map() // id do jogador -> { efeito: nível que este código aplicou }

function updateEffect(player, effect, level, own) {
    const appliedLevel = own[effect] ?? 0
    if (!level && !appliedLevel) return
    let current = player.getEffect(effect)
    if (appliedLevel && appliedLevel !== level) {
        // só tira o que veio da forma, não o de um jutsu ou poção mais forte
        if (current?.amplifier === appliedLevel - 1) {
            player.removeEffect(effect)
            current = undefined
        }
        own[effect] = 0
    }
    if (!level) return
    own[effect] = level
    if (current && (current.amplifier > level - 1 || (current.amplifier === level - 1 && current.duration > DURATION / 2))) return
    player.addEffect(effect, DURATION, { amplifier: level - 1, showParticles: false })
}

mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        if (player.getComponent("minecraft:health").currentValue <= 0) continue
        const form = activeForm(player)
        if (!appliedEffects.has(player.id)) appliedEffects.set(player.id, {})
        for (const [effect, levelFor] of Object.entries(EFFECTS)) updateEffect(player, effect, levelFor(form, player), appliedEffects.get(player.id))
    }
}, 5)

mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => appliedEffects.delete(playerId))


//-----------------REGENERAÇÃO DAS FORMAS------------------------//
// Para quando o jogador leva dano (regenerationPaused). Cura a vida direto, em vez de usar o efeito de regeneração, que não estava enchendo a vida
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        const healing = activeForm(player)?.regeneration
        const health = healing && !regenerationPaused(player) && player.getComponent("minecraft:health")
        if (!health || health.currentValue <= 0 || health.currentValue >= health.effectiveMax) continue
        health.setCurrentValue(Math.min(health.effectiveMax, health.currentValue + healing / 2))
    }
}, 10)
