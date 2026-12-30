import * as mc from "@minecraft/server"
import { ActionFormData } from "@minecraft/server-ui"
import { HAIR_COLORS, CUSTOMIZATIONS } from "./config.js"
import { msg, t } from "./text.js"

// Cada parte do corpo é uma propriedade do jogador (fox:rosto = "piercings"), que o resource pack lê para
// desenhar o item. O que está vestido também fica gravado, para voltar depois de morrer.
const TABS = [
    { id: "clothes", empty: "no_clothes" },
    { id: "accessories", empty: "no_accessories" },
    { id: "masks", empty: "no_masks" },
    { id: "hairs" }, // tela própria: fox:visual3
]
const PLACES = 6 // cartões que cabem na tela
const PARTS = [...new Set(CUSTOMIZATIONS.map(item => item.part))]

const wornOn = (player, part) => player.getDynamicProperty(`fox:veste_${part}`)
const isWearing = (player, item) => wornOn(player, item.part) === item.id

function wear(player, part, id) {
    player.setDynamicProperty(`fox:veste_${part}`, id)
    player.setProperty(`fox:${part}`, id ?? "none")
}

//-----------------CABELOS------------------------//
const HAIRS = CUSTOMIZATIONS.filter(item => item.category === "hairs").slice(0, 8) // cabem 8 na tela
const hairColorOf = player => {
    const color = player.getDynamicProperty("fox:cor_cabelo")
    return typeof color === "number" && color >= 0 && color < HAIR_COLORS ? color : 0
}
function paintHair(player, color) {
    player.setDynamicProperty("fox:cor_cabelo", color)
    player.setProperty("fox:cor_cabelo", color)
}

// Depois dos botões comuns: um par por cabelo (cartão e moldura) e um botão por cor
function addHairs(screen, player) {
    const color = hairColorOf(player)
    for (const item of HAIRS) {
        screen.button("", `textures/ui/fox/cabelo_${item.id}_${color}`)
        screen.button("", `textures/ui/fox/${isWearing(player, item) ? "marca_cabelo" : "vazio"}`)
    }
    for (let i = 0; i < HAIR_COLORS; i++) screen.button("", `textures/ui/fox/cor_${i}${i === color ? "_sim" : ""}`)
}
function chooseHair(player, pressed) {
    const color = pressed - HAIRS.length * 2
    if (color >= 0) {
        paintHair(player, color)
        player.playSound("random.orb", { pitch: 1.2 })
    } else toggle(player, HAIRS[pressed >> 1])
}

function toggle(player, item) {
    const removing = isWearing(player, item)
    wear(player, item.part, removing ? undefined : item.id)
    player.playSound("armor.equip_generic", { pitch: removing ? 0.8 : 1.1 })
}

//-----------------TELA------------------------//
// Posições na tela (ui/fox_telas.json, títulos fox:visual0 a 3): 0-3 abas, 4 voltar, 5 jogador, 6 resumo, 7 dica e,
// a partir do 8, um par por cartão: o cartão e a moldura de selecionado
const BACK = TABS.length
const CARDS = TABS.length + 4

// Devolve true quando o jogador quer voltar aos atributos
export async function openCustomization(player) {
    let tab = Math.max(0, TABS.findIndex(({ id }) => CUSTOMIZATIONS.some(item => item.category === id)))
    let page = 0
    while (player.isValid()) {
        const onHairTab = TABS[tab].id === "hairs"
        const items = CUSTOMIZATIONS.filter(item => item.category === TABS[tab].id)
        // se não couberem todos, o último cartão vira o botão da próxima página
        const hasMore = items.length > PLACES
        const perPage = hasMore ? PLACES - 1 : PLACES
        const onScreen = items.slice(page * perPage, (page + 1) * perPage)
        const wornCount = CUSTOMIZATIONS.filter(item => isWearing(player, item)).length

        const screen = new ActionFormData().title(`fox:visual${tab}`)
        TABS.forEach(({ id }, i) => screen.button(msg(i === tab ? "§e" : "§7", t(`tab.${id}`))))
        screen.button(t("ui.attributes"))
        screen.button(player.name)
        screen.button(msg("§7", t("wearing"), `: §f${wornCount}`))
        if (onHairTab) {
            const hair = HAIRS.find(item => isWearing(player, item))
            screen.button(msg("§e", t(hair ? `wear.${hair.id}` : "no_hair"), "\n§f", t(`hair_color.${hairColorOf(player)}`)))
            addHairs(screen, player)
        } else screen.button(items.length ? msg("§e", t("click_item"), "\n§f", t("wear_or_remove")) : msg("§7", t(TABS[tab].empty)))
        for (let i = 0; i < PLACES && !onHairTab; i++) {
            const item = onScreen[i], more = hasMore && i === PLACES - 1
            const image = more ? "item_mais" : item ? `item_${item.id}` : "vazio"
            screen.button(more ? msg("§f", t("more")) : item ? t(`wear.${item.id}`) : "", `textures/ui/fox/${image}`)
            screen.button("", `textures/ui/fox/${item && isWearing(player, item) ? "marca_item" : "vazio"}`)
        }

        const { canceled, selection } = await screen.show(player)
        if (canceled || selection === undefined || !player.isValid()) return false
        if (selection === BACK) return true
        if (selection < TABS.length) {
            tab = selection
            page = 0
            continue
        }
        if (onHairTab) {
            chooseHair(player, selection - CARDS)
            continue
        }
        const spot = (selection - CARDS) / 2
        const item = onScreen[spot]
        if (item) {
            toggle(player, item)
        } else if (hasMore && spot === PLACES - 1) {
            page = (page + 1) % Math.ceil(items.length / perPage)
        }
    }
    return false
}

mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    for (const part of PARTS) {
        const id = wornOn(player, part)
        // um item que saiu do config.js não pode ficar preso no jogador
        const exists = CUSTOMIZATIONS.some(item => item.part === part && item.id === id)
        wear(player, part, exists ? id : undefined)
    }
    paintHair(player, hairColorOf(player))
})
