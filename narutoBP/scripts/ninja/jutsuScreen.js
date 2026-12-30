import { ActionFormData } from "@minecraft/server-ui"
import { ninjutsuOf } from "./combat.js"
import { JUTSUS } from "./config.js"
import { elementOf, hasRinnegan } from "./playerData.js"
import { PLACES, updateJutsus } from "./hotbar.js"
import { toggleJutsu, available, equipped, isChosen } from "./jutsuChoice.js"
import { msg, t } from "./text.js"

const ROWS = 4 // cartões que cabem na tela

// Posições na tela (ui/fox_telas.json, títulos fox:jutsus0 e 1): 0-1 abas, 2 voltar, 3 jogador, 4 resumo, 5 dica e,
// a partir do 6, dois por linha: o cartão e a moldura de escolhido. Por último, a página da aba do rinnegan
const BACK = 2
const CARDS = 6
const PAGE = CARDS + ROWS * 2

function addCard(screen, player, jutsu) {
    if (!jutsu) return screen.button("", "textures/ui/fox/vazio").button("", "textures/ui/fox/vazio")
    const allowed = available(player, jutsu)
    screen.button(msg(allowed ? "§f" : "§8", `${jutsu.name}\n`, ...allowed ? ["§7", t("damage"), ` §d+${Math.round((ninjutsuOf(player) - 1) * 100)}%`] : ["§8", t("needs_rinnegan")]), `textures/items/${jutsu.icon}`)
    screen.button("", `textures/ui/fox/${allowed && isChosen(player, jutsu) ? "marca_larga" : "vazio"}`)
}

// Devolve true quando o jogador quer voltar aos atributos
export async function openJutsus(player) {
    let tab = 0, page = 0, full = false
    while (player.isValid()) {
        const element = elementOf(player), rinnegan = hasRinnegan(player)
        if (!rinnegan) tab = 0
        const all = JUTSUS.filter(jutsu => jutsu.element === (tab ? "rinnegan" : element?.id)), pages = Math.ceil(all.length / ROWS)
        if (!tab || page >= pages) page = 0
        const list = all.slice(page * ROWS, (page + 1) * ROWS)
        const screen = new ActionFormData().title(`fox:jutsus${tab}`)
        screen.button(msg(tab ? "§7" : "§e", element ? t(`tab.${element.id}`) : "?"))
        screen.button(rinnegan ? `${tab ? "§e" : "§7"}RINNEGAN` : "") // sem texto, a aba some da tela
        screen.button(t("ui.attributes"))
        screen.button(player.name)
        screen.button(msg("§7", t("in_hotbar"), `: §f${equipped(player).length}/${PLACES}`))
        screen.button(full ? msg("§c", t("hotbar_full"), "\n§f", t("hotbar_full_tip")) : msg("§e", t("sneak_twice"), "\n§f", t("show_jutsus")))
        full = false
        for (let i = 0; i < ROWS; i++) addCard(screen, player, list[i])
        if (tab) screen.button(pages > 1 ? `§e${page + 1}/${pages} >` : "")

        const { canceled, selection } = await screen.show(player)
        if (canceled || selection === undefined || !player.isValid()) return false
        if (selection === BACK) return true
        if (selection < BACK) {
            tab = selection === 1 && !rinnegan ? 0 : selection
            continue
        }
        if (selection === PAGE) {
            page = (page + 1) % pages
            continue
        }
        const jutsu = list[(selection - CARDS) / 2]
        if (!jutsu) continue
        if (!available(player, jutsu)) {
            player.playSound("note.bass", { pitch: 0.7 })
            continue
        }
        // só cabem 8 na hotbar: o que passasse disso ficaria marcado sem aparecer
        if (!isChosen(player, jutsu) && equipped(player).length >= PLACES) {
            full = true
            player.playSound("note.bass", { pitch: 0.7 })
            continue
        }
        player.playSound("random.orb", { pitch: toggleJutsu(player, jutsu) ? 1 : 0.7 })
        updateJutsus(player)
    }
    return false
}
