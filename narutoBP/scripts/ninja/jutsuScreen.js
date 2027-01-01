import { ActionFormData } from "@minecraft/server-ui"
import { ninjutsuOf } from "./combat.js"
import { ELEMENTS, JUTSUS } from "./config.js"
import { isJinchuuriki } from "./jinchuuriki.js"
import { buyJutsu, missingFor } from "./learn.js"
import { isAwakened, masteryNeeded, masteryOf, natureBonus, nextJutsu, priceOf } from "./mastery.js"
import { elementOf, hasRinnegan } from "./playerData.js"
import { pointsOf } from "./points.js"
import { updateJutsus } from "./hotbar.js"
import { CAPACITY, toggleJutsu, available, equipped, isChosen } from "./jutsuChoice.js"
import { msg, t } from "./text.js"

const ROWS = 4 // cartões que cabem na tela

// Posições na tela (ui/fox_telas.json): 0-1 abas, 2 voltar, 3 jogador (ou a maestria, na aba do elemento), 4 resumo, 5 dica e, a partir do 6, dois por
// linha: o cartão e a moldura de escolhido (ou o cadeado). Por último, a página e a terceira aba.
// O título diz qual aba está aberta: fox:jutsus0 e 1 com até duas abas, fox:jutsus2, 3 e 4 com três.
// Com mais de três, fox:jutsus5: as abas viram ícones, e vêm depois de tudo, 8 botões, 8 desenhos e 8 molduras da aberta
const BACK = 2
const CARDS = 6
const PAGE = CARDS + ROWS * 2
const THIRD_TAB = PAGE + 1
const ICON_TABS = THIRD_TAB + 1, MOST_TABS = 8

// A primeira é a do elemento de nascença, depois os despertados; as últimas só existem para quem tem o rinnegan ou o Shukaku
function tabsOf(player) {
    const element = elementOf(player), tabs = [{ element: element?.id, name: element ? t(`tab.${element.id}`) : "?", icon: `textures/ui/fox/emblema_${element?.id ?? "fogo"}` }]
    for (const { id } of ELEMENTS) if (id !== element?.id && isAwakened(player, id)) tabs.push({ element: id, name: t(`tab.${id}`), icon: `textures/ui/fox/emblema_${id}` })
    if (hasRinnegan(player)) tabs.push({ element: "rinnegan", name: "RINNEGAN", icon: "textures/ui/fox/rinnegan" })
    if (isJinchuuriki(player)) tabs.push({ element: "areia", name: t("tab.areia"), icon: "textures/items/areia_onda" })
    return tabs
}

// Os dos elementos se aprendem aqui; os do rinnegan e os de areia dependem de uma condição
const isNature = element => ELEMENTS.some(({ id }) => id === element)
const needsLearning = (player, jutsu) => isNature(jutsu.element) && !available(player, jutsu)

// Quanto o dano sobe (ou desce, num elemento que não é o de nascença)
function damageText(player, jutsu) {
    const percent = Math.round((ninjutsuOf(player) * natureBonus(player, jutsu) - 1) * 100)
    return ` ${percent < 0 ? "§c" : "§d+"}${percent}%`
}

function addLockedCard(screen, player, jutsu) {
    const missing = missingFor(player, jutsu, pointsOf(player))
    const line = missing === "mastery" ? ["§8", t("mastery"), ` ${masteryOf(player, jutsu.element)}/${masteryNeeded(player, jutsu)}`]
        : missing === "order" ? ["§8", t("learn_before", nextJutsu(player, jutsu.element).name)]
            : [missing ? "§c" : "§a", t("points", priceOf(jutsu))]
    const open = !missing || missing === "points"
    screen.button(msg(open ? "§f" : "§8", `${jutsu.name}\n`, ...line), `textures/items/${jutsu.icon}`)
    screen.button("", `textures/ui/fox/${open ? "cadeado_aberto" : "cadeado"}`)
}

// O que aparece na dica depois de clicar num jutsu ainda não aprendido
const TIPS = {
    mastery: () => msg("§c", t("need_mastery"), "\n§f", t("hit_enemies")),
    order: () => msg("§c", t("learn_in_order")),
    points: (player, jutsu) => msg("§c", t("missing_points", priceOf(jutsu) - pointsOf(player))),
    confirm: () => msg("§a", t("click_again"), "\n§f", t("to_learn")),
}

function addCard(screen, player, jutsu) {
    if (!jutsu) return screen.button("", "textures/ui/fox/vazio").button("", "textures/ui/fox/vazio")
    if (needsLearning(player, jutsu)) return addLockedCard(screen, player, jutsu)
    const allowed = available(player, jutsu)
    screen.button(msg(allowed ? "§f" : "§8", `${jutsu.name}\n`, ...allowed ? ["§7", t("damage"), damageText(player, jutsu)] : ["§8", t(jutsu.element === "areia" ? "needs_jinchuuriki" : "needs_rinnegan")]), `textures/items/${jutsu.icon}`)
    screen.button("", `textures/ui/fox/${allowed && isChosen(player, jutsu) ? "marca_larga" : "vazio"}`)
}

// Devolve true quando o jogador quer voltar aos atributos
export async function openJutsus(player) {
    let tab = 0, page = 0, full = false, tip, buying // buying: o jutsu que espera o segundo clique
    while (player.isValid()) {
        const tabs = tabsOf(player)
        if (!tabs[tab]) tab = 0
        const all = JUTSUS.filter(jutsu => jutsu.element === tabs[tab].element), pages = Math.ceil(all.length / ROWS)
        if (page >= pages) page = 0
        const list = all.slice(page * ROWS, (page + 1) * ROWS)
        const icons = tabs.length > 3, { element } = tabs[tab]
        const tabText = i => !icons && tabs[i] ? msg(i === tab ? "§e" : "§7", tabs[i].name) : "" // sem texto, a aba some da tela
        const screen = new ActionFormData().title(`fox:jutsus${icons ? 5 : tab + (tabs.length > 2 ? 2 : 0)}`)
        screen.button(tabText(0)).button(tabText(1))
        screen.button(t("ui.attributes"))
        screen.button(isNature(element) ? msg("§7", t(icons ? `element.${element}` : "mastery"), `: §b${masteryOf(player, element)}/100`) : icons ? tabs[tab].name : player.name)
        screen.button(msg("§7", t("in_hotbar"), `: §f${equipped(player).length}/${CAPACITY}`))
        screen.button(tip ?? (full ? msg("§c", t("hotbar_full"), "\n§f", t("hotbar_full_tip")) : msg("§e", t("sneak_twice"), "\n§f", t("show_jutsus"))))
        full = false
        tip = undefined
        for (let i = 0; i < ROWS; i++) addCard(screen, player, list[i])
        screen.button(pages > 1 ? `§e${page + 1}/${pages} >` : "").button(tabText(2))
        if (icons) {
            for (let i = 0; i < MOST_TABS; i++) screen.button(tabs[i] ? "§r " : "")
            for (let i = 0; i < MOST_TABS; i++) screen.button("", tabs[i]?.icon ?? "textures/ui/fox/vazio")
            for (let i = 0; i < MOST_TABS; i++) screen.button("", `textures/ui/fox/${i === tab ? "marca_aba" : "vazio"}`)
        }

        const { canceled, selection } = await screen.show(player)
        if (canceled || selection === undefined || !player.isValid()) return false
        if (selection === BACK) return true
        const confirmed = buying
        buying = undefined
        if (selection < BACK || selection >= THIRD_TAB) {
            tab = selection === THIRD_TAB ? 2 : selection < BACK ? selection : (selection - ICON_TABS) % MOST_TABS
            page = 0
            continue
        }
        if (selection === PAGE) {
            page = (page + 1) % Math.max(1, pages)
            continue
        }
        const jutsu = list[(selection - CARDS) / 2]
        if (!jutsu) continue
        if (needsLearning(player, jutsu)) {
            const missing = missingFor(player, jutsu, pointsOf(player))
            if (!missing && confirmed === jutsu) {
                buyJutsu(player, jutsu)
                continue
            }
            if (!missing) buying = jutsu
            tip = TIPS[missing ?? "confirm"](player, jutsu)
            player.playSound(missing ? "note.bass" : "random.click", { pitch: missing ? 0.7 : 1 })
            continue
        }
        if (!available(player, jutsu)) {
            player.playSound("note.bass", { pitch: 0.7 })
            continue
        }
        // só cabem 16, 8 em cada inventário: o que passasse disso ficaria marcado sem aparecer
        if (!isChosen(player, jutsu) && equipped(player).length >= CAPACITY) {
            full = true
            player.playSound("note.bass", { pitch: 0.7 })
            continue
        }
        player.playSound("random.orb", { pitch: toggleJutsu(player, jutsu) ? 1 : 0.7 })
        updateJutsus(player)
    }
    return false
}
