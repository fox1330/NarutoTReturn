import * as mc from "@minecraft/server"
import { tune } from "./loadBalance.js"
import { readReturn } from "./places.js"

// Enquanto o jogador está no portão do selo (sealGate.js) ou preso num genjutsu (dreamWorld.js), o corpo dele continua no mundo: a entidade fox:corpo_selo,
// desenhada com os mesmos modelos do jogador (entity/jogador/corpo.entity.json, no resource pack). A aparência vem das
// mesmas propriedades, copiadas dele. Uma roupa ou cabelo novo precisa entrar no jogador e no corpo.
const TYPE = "fox:corpo_selo", OWNER = "fox:dono"
export const RETURN = "fox:portao_volta" // de onde ele veio, gravado nele. Só existe enquanto ele está no portão
export const DREAM = "fox:genjutsu_volta" // o mesmo, para o mundo da ilusão
const LOOK = ["modes", "doujutsu", "olho_rinnegan", "domu", "rosto", "bandana", "mascara", "roupa", "manto", "cabelo", "cor_cabelo", "selo_kurama"].map(name => `fox:${name}`)
const EQUIPMENT = {
    Head: "slot.armor.head", Chest: "slot.armor.chest", Legs: "slot.armor.legs", Feet: "slot.armor.feet",
    Mainhand: "slot.weapon.mainhand", Offhand: "slot.weapon.offhand",
}
const RULES = { visible: 1 }
tune(["jinchuuriki"], { seal_gate_body_in_world: [RULES, "visible", { max: 1, integer: true }] }) // 0 = o corpo não fica no mundo

const bodies = new Map() // id do corpo -> { body, worn: o que já está vestido nele, mode: a forma mostrada no lugar da do jogador }
const missing = new Map() // id do jogador -> há quantas conferências ele está sem corpo
const known = body => {
    if (!bodies.has(body.id)) bodies.set(body.id, { body, worn: {} })
    return bodies.get(body.id)
}
const ownerOf = body => body.getDynamicProperty(OWNER)
const awayKey = player => player.getDynamicProperty(DREAM) !== undefined ? DREAM : RULES.visible > 0 && player.getDynamicProperty(RETURN) !== undefined ? RETURN : undefined
const isAway = player => awayKey(player) !== undefined

/** A aparência do jogador em outra entidade com as mesmas propriedades: o corpo, e as cópias do genjutsu */
export function copyLook(player, { body, worn, mode }) {
    for (const property of LOOK) {
        const value = property === "fox:modes" && mode ? mode : player.getProperty(property)
        if (body.getProperty(property) !== value) body.setProperty(property, value)
    }
    if (body.nameTag !== player.nameTag) body.nameTag = player.nameTag
    const equipment = player.getComponent("minecraft:equippable")
    for (const [slot, place] of Object.entries(EQUIPMENT)) {
        const item = equipment?.getEquipment(slot)?.typeId ?? "air"
        if (worn[slot] === item) continue
        worn[slot] = item
        const give = id => body.runCommand(`replaceitem entity @s ${place} 0 ${id}`)
        // os comandos do jogo não conhecem os itens fora do inventário criativo (rinnegan, mangekyou...): com eles, a mão fica vazia
        try { give(item) } catch { try { give("air") } catch (error) { console.warn(`[corpo] ${error}`) } }
    }
}

const entryOf = playerId => [...bodies.values()].find(({ body }) => body.isValid() && ownerOf(body) === playerId)
/** O corpo deste jogador, se estiver num lugar carregado */
export const bodyOf = playerId => entryOf(playerId)?.body
/** Mostra outra forma no corpo, sem mudar a do jogador. Sem mode, volta a copiar a dele */
export function showMode(playerId, mode) {
    const entry = entryOf(playerId)
    if (!entry) return
    entry.mode = mode
    if (mode) entry.body.setProperty("fox:modes", mode)
}

/** Põe o corpo no lugar de onde ele saiu */
export function leaveBody(player) {
    const spot = isAway(player) && readReturn(player, awayKey(player))
    if (!spot) return
    removeBody(player)
    try {
        const body = spot.dimension.spawnEntity(TYPE, spot.location)
        body.setDynamicProperty(OWNER, player.id)
        body.teleport(spot.location, { rotation: spot.rotation })
        copyLook(player, known(body))
    } catch (error) { console.warn(`[corpo] ${error}`) }
}

/** Tira o corpo do mundo: ele voltou. Se o lugar ainda não carregou, sai assim que carregar */
export function removeBody(player) {
    missing.delete(player.id)
    for (const [id, { body }] of bodies) {
        if (body.isValid() && ownerOf(body) !== player.id) continue
        bodies.delete(id)
        if (body.isValid()) body.remove()
    }
}

function isLoaded(dimension, { x, y, z }) {
    const { min, max } = dimension.heightRange
    try { return !!dimension.getBlock({ x, y: Math.max(min, Math.min(y, max - 1)), z }) } catch { return false }
}

function check() {
    const online = new Map(mc.world.getAllPlayers().map(player => [player.id, player])), present = new Set()
    for (const [id, entry] of [...bodies].reverse()) { // o mais novo primeiro: nunca ficam dois do mesmo jogador
        const { body } = entry
        if (!body.isValid()) { bodies.delete(id); continue }
        const owner = ownerOf(body), player = online.get(owner)
        if (owner === undefined || present.has(owner) || (player && !isAway(player))) {
            bodies.delete(id)
            body.remove()
            continue
        }
        present.add(owner)
        if (player) copyLook(player, entry) // quem saiu do mundo lá dentro continua com o corpo aqui
    }
    for (const player of online.values()) { // o corpo sumiu com o lugar carregado: põe outro
        if (present.has(player.id) || !isAway(player)) { missing.delete(player.id); continue }
        const { location, dimension } = readReturn(player, awayKey(player))
        const times = dimension.id !== player.dimension.id && isLoaded(dimension, location) ? (missing.get(player.id) ?? 0) + 1 : 0
        missing.set(player.id, times)
        if (times >= 8) leaveBody(player)
    }
}
const tryCheck = () => { try { check() } catch (error) { console.warn(`[corpo] ${error}`) } }
mc.system.runInterval(tryCheck, 5)

// Um corpo que carregou junto com o lugar: do mundo que foi fechado, ou de quem acabou de voltar
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => {
    if (!entity.isValid() || entity.typeId !== TYPE) return
    known(entity)
    tryCheck()
})
// depois de um /reload, os que já estavam carregados
mc.system.run(() => {
    for (const id of ["overworld", "nether", "the_end"]) for (const body of mc.world.getDimension(id).getEntities({ type: TYPE })) known(body)
})
