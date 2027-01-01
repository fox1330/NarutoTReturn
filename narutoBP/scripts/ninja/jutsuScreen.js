import { ActionFormData } from "@minecraft/server-ui"
import { ninjutsuOf } from "./combat.js"
import { JUTSUS } from "./config.js"
import { isJinchuuriki } from "./jinchuuriki.js"
import { elementOf, hasRinnegan } from "./playerData.js"
import { updateJutsus } from "./hotbar.js"
import { CAPACITY, toggleJutsu, available, equipped, isChosen } from "./jutsuChoice.js"
import { msg, t } from "./text.js"

const ROWS = 4 // cartões que cabem na tela

// Posições na tela (ui/fox_telas.json): 0-1 abas, 2 voltar, 3 jogador, 4 resumo, 5 dica e, a partir do 6, dois por
// linha: o cartão e a moldura de escolhido. Por último, a página e a terceira aba.
// O título diz qual aba está aberta: fox:jutsus0 e 1 com até duas abas, fox:jutsus2, 3 e 4 com três
const BACK = 2
const CARDS = 6
const PAGE = CARDS + ROWS * 2
const THIRD_TAB = PAGE + 1

// A primeira é a do elemento; as outras só existem para quem tem o rinnegan ou o Shukaku
function tabsOf(player) {
    const element = elementOf(player), tabs = [{ element: element?.id, name: element ? t(`tab.${element.id}`) : "?" }]
    if (hasRinnegan(player)) tabs.push({ element: "rinnegan", name: "RINNEGAN" })
    if (isJinchuuriki(player)) tabs.push({ element: "areia", name: t("tab.areia") })
    return tabs
}

function addCard(screen, player, jutsu) {
    if (!jutsu) return screen.button("", "textures/ui/fox/vazio").button("", "textures/ui/fox/vazio")
    const allowed = available(player, jutsu)
    screen.button(msg(allowed ? "§f" : "§8", `${jutsu.name}\n`, ...allowed ? ["§7", t("damage"), ` §d+${Math.round((ninjutsuOf(player) - 1) * 100)}%`] : ["§8", t(jutsu.element === "areia" ? "needs_jinchuuriki" : "needs_rinnegan")]), `textures/items/${jutsu.icon}`)
    screen.button("", `textures/ui/fox/${allowed && isChosen(player, jutsu) ? "marca_larga" : "vazio"}`)
}

// Devolve true quando o jogador quer voltar aos atributos
export async function openJutsus(player) {
    let tab = 0, page = 0, full = false
    while (player.isValid()) {
        const tabs = tabsOf(player)
        if (!tabs[tab]) tab = 0
        const all = JUTSUS.filter(jutsu => jutsu.element === tabs[tab].element), pages = Math.ceil(all.length / ROWS)
        if (page >= pages) page = 0
        const list = all.slice(page * ROWS, (page + 1) * ROWS)
        const tabText = i => tabs[i] ? msg(i === tab ? "§e" : "§7", tabs[i].name) : "" // sem texto, a aba some da tela
        const screen = new ActionFormData().title(`fox:jutsus${tab + (tabs.length > 2 ? 2 : 0)}`)
        screen.button(tabText(0)).button(tabText(1))
        screen.button(t("ui.attributes"))
        screen.button(player.name)
        screen.button(msg("§7", t("in_hotbar"), `: §f${equipped(player).length}/${CAPACITY}`))
        screen.button(full ? msg("§c", t("hotbar_full"), "\n§f", t("hotbar_full_tip")) : msg("§e", t("sneak_twice"), "\n§f", t("show_jutsus")))
        full = false
        for (let i = 0; i < ROWS; i++) addCard(screen, player, list[i])
        screen.button(pages > 1 ? `§e${page + 1}/${pages} >` : "").button(tabText(2))

        const { canceled, selection } = await screen.show(player)
        if (canceled || selection === undefined || !player.isValid()) return false
        if (selection === BACK) return true
        if (selection < BACK || selection === THIRD_TAB) {
            tab = selection === THIRD_TAB ? 2 : selection
            page = 0
            continue
        }
        if (selection === PAGE) {
            page = (page + 1) % Math.max(1, pages)
            continue
        }
        const jutsu = list[(selection - CARDS) / 2]
        if (!jutsu) continue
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
