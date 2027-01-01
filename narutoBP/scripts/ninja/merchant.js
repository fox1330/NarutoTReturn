import * as mc from "@minecraft/server"
import { ActionFormData } from "@minecraft/server-ui"
import { colorOf, giveScroll, scrollChance, SCROLL_ELEMENTS } from "./elementScroll.js"
import { tune } from "./loadBalance.js"
import { isAwakened } from "./mastery.js"
import { elementOf, isBorn } from "./playerData.js"
import { pointsOf, spendPoints } from "./points.js"
import { msg, t } from "./text.js"

// Mercador ninja (entities/mercador): vende pergaminhos de elemento por pontos. Aparece de manhã perto de um jogador e vai embora ao anoitecer.
// O que ele vende muda a cada dia e é igual em todos os mercadores. Não esgota: dá para comprar quantos quiser.
// O que nasce de um ovo fica para sempre: agachado com um graveto na mão, interagir o remove.
const TYPE = "fox:mercador"
const VISITOR = "fox_visita" // tag de quem veio sozinho
const SHOP = { price: 250, variety: 3, visits: 1 }
tune(["ninja_merchant"], {
    scroll_price: [SHOP, "price", { max: 1000000, integer: true }],
    different_scrolls_per_day: [SHOP, "variety", { min: 1, max: 3, integer: true }], // a tela tem 3 cartões
    visits_players: [SHOP, "visits", { max: 1, integer: true }],
})

//-----------------ESTOQUE------------------------//
const STOCK = "fox:loja" // no mundo: "dia|elementos"
function stock() {
    const today = String(mc.world.getDay()), [day, list = ""] = String(mc.world.getDynamicProperty(STOCK) ?? "").split("|")
    if (day === today) return list.split(",").slice(0, SHOP.variety)
    const left = [...SCROLL_ELEMENTS], drawn = []
    while (drawn.length < 3) drawn.push(...left.splice(Math.floor(Math.random() * left.length), 1))
    mc.world.setDynamicProperty(STOCK, `${today}|${drawn.join(",")}`)
    return drawn.slice(0, SHOP.variety)
}

//-----------------TELA------------------------//
// Posições (ui/fox_telas.json, fox:loja): 0 pontos, 1 aviso do estoque, 2 fala, depois dois por linha: o cartão e a moldura. Por último, a chance
const CARDS = 3, ROWS = 3
const openShops = new Set()

const scrollName = element => t("scroll.name", t(`element.${element}`))
function addCard(screen, player, element, chosen) {
    if (!element) return screen.button("", "textures/ui/fox/vazio").button("", "textures/ui/fox/vazio")
    const known = element === elementOf(player)?.id || isAwakened(player, element)
    const line = [pointsOf(player) >= SHOP.price ? "§a" : "§c", t("points", SHOP.price), ...known ? ["  §8", t("shop.known")] : []]
    screen.button(msg(colorOf(element), scrollName(element), "\n", ...line), `textures/items/pergaminho_${element}`)
    screen.button("", `textures/ui/fox/${chosen ? "marca_larga" : "vazio"}`)
}

async function openShop(player) {
    if (openShops.has(player.id) || !isBorn(player)) return
    const { id } = player
    openShops.add(id)
    try {
        let talk = msg("§f", t("shop.greeting")), buying
        while (player.isValid()) {
            const list = stock()
            const screen = new ActionFormData().title("fox:loja")
            screen.button(msg("§7", t("your_points"), `: §a${pointsOf(player)}`)).button(msg("§7", t("shop.daily"))).button(talk)
            for (let i = 0; i < ROWS; i++) addCard(screen, player, list[i], list[i] && list[i] === buying)
            screen.button(msg("§7", t("shop.odds", scrollChance())))

            const { canceled, selection } = await screen.show(player)
            if (canceled || selection === undefined || !player.isValid()) return
            const element = list[(selection - CARDS) / 2], confirmed = buying
            buying = undefined
            if (!element) continue
            if (!stock().includes(element)) talk = msg("§e", t("shop.changed")) // virou o dia com a tela aberta
            else if (pointsOf(player) < SHOP.price) talk = msg("§c", t("missing_points", SHOP.price - pointsOf(player)))
            else if (confirmed !== element) {
                buying = element
                talk = msg("§a", t("shop.confirm"))
                player.playSound("random.click")
                continue
            } else {
                spendPoints(player, SHOP.price)
                giveScroll(player, element)
                buying = element // segue marcado: para levar vários, cada clique a mais compra outro
                talk = msg("§a", t("shop.thanks"))
                player.playSound("random.orb")
                continue
            }
            player.playSound("note.bass", { pitch: 0.7 })
        }
    } catch (error) {
        console.warn(`[merchant] ${error}`)
    } finally {
        openShops.delete(id)
    }
}

mc.world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { player, target, itemStack } = event
    if (target.typeId !== TYPE) return
    event.cancel = true
    const remove = player.isSneaking && itemStack?.typeId === "minecraft:stick"
    mc.system.run(() => {
        if (!player.isValid() || !target.isValid()) return
        if (!remove) openShop(player)
        else if (!target.hasTag(VISITOR)) leave(target)
    })
})

//-----------------VISITA------------------------//
const LAST_VISIT = "fox:mercador_dia"
const ARRIVES = 1000, LAST_ARRIVAL = 9000, LEAVES = 12500 // hora do dia, em ticks

function leave(merchant) {
    const { dimension: dim, location } = merchant
    try {
        for (let i = 0; i < 10; i++) dim.spawnParticle("minecraft:large_explosion", { x: location.x + Math.random() - 0.5, y: location.y + Math.random() * 2, z: location.z + Math.random() - 0.5 })
        dim.playSound("random.fizz", location, { volume: 0.6, pitch: 1.4 })
    } catch { }
    merchant.remove()
}

// Um lugar a céu aberto perto do jogador: nem água, nem copa de árvore, nem muito acima ou abaixo dele
function placeNear(player) {
    for (let i = 0; i < 8; i++) {
        const angle = Math.random() * Math.PI * 2, far = 8 + Math.random() * 10
        const x = Math.floor(player.location.x + Math.cos(angle) * far), z = Math.floor(player.location.z + Math.sin(angle) * far)
        const ground = player.dimension.getTopmostBlock({ x, z })
        if (!ground || ground.isLiquid || ground.typeId.includes("leaves") || Math.abs(ground.location.y - player.location.y) > 10) continue
        return { x: x + 0.5, y: ground.location.y + 1, z: z + 0.5 }
    }
}

function visit() {
    const day = mc.world.getDay(), hour = mc.world.getTimeOfDay(), overworld = mc.world.getDimension("overworld")
    for (const merchant of overworld.getEntities({ type: TYPE, tags: [VISITOR] })) {
        if (hour >= LEAVES || merchant.getDynamicProperty(LAST_VISIT) !== day || !SHOP.visits) leave(merchant)
    }
    if (!SHOP.visits || hour < ARRIVES || hour > LAST_ARRIVAL || mc.world.getDynamicProperty(LAST_VISIT) === day) return
    const players = mc.world.getAllPlayers().filter(player => player.dimension.id === overworld.id && isBorn(player))
    const player = players[Math.floor(Math.random() * players.length)], place = player && placeNear(player)
    if (!place) return // numa caverna ou no mar: tenta de novo daqui a pouco
    const merchant = overworld.spawnEntity(TYPE, place)
    merchant.addTag(VISITOR)
    merchant.setDynamicProperty(LAST_VISIT, day)
    mc.world.setDynamicProperty(LAST_VISIT, day)
    player.sendMessage(msg("§6", t("shop.arrived")))
    player.playSound("block.bell.hit", { volume: 0.8 })
}
mc.system.runInterval(() => {
    try { visit() } catch (error) { console.warn(`[merchant] ${error}`) } // comum em chunk não carregado
}, 200)
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => openShops.delete(playerId))
