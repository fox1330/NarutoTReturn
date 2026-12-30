import * as mc from "@minecraft/server"
import { chakraDownRate } from "../chakra.js"
import { effect, sound, startUseCooldown, up } from "./elements/base.js"
import { insidePocket, leavePocket, openPocket, ownTrip, sendToPocket } from "./pocket.js"
import { lockMovement } from "../ninja/inputLock.js"
import { isHidden, startIntangible, stopIntangible } from "../ninja/intangible.js"
import { mangekyouOf } from "../ninja/playerData.js"
import { moveDirection } from "../ninja/superJump.js"
import { msg, t } from "../ninja/text.js"

// Kamui em si mesmo (segurar a skill): o corpo é puxado para o olho direito e o jogador some.
// Sumido, nada o vê nem o acerta, e ele atravessa blocos, até usar a skill de novo. Agachado, a skill o leva para
// a outra dimensão (pocket.js), e usada lá dentro ela o traz de volta.
// hold: ticks segurando. chakra: por segundo. cooldown: segundos, depois de voltar. walls: 0 = não atravessa blocos
export const SELF = { hold: 40, chakra: 0, cooldown: 10, walls: 1 }
const ITEM = "mk_kamui"
const BODY = "fox:kamui_corpo" // puxado: entrando no olho; oculto: sem corpo; voltando: saindo do olho (entity/jogador/player.entity.json, no resource pack)
const PULL = 24 // duração de animation.kamui.corpo, em ticks: a mesma na ida e na volta
const SAVED = "fox:kamui_modo" // modo de jogo e lugar de antes de entrar num bloco, para quem sair do mundo lá dentro
const EFFECTS = [["invisibility", 0], ["weakness", 255]] // os monstros não o percebem, e ele não fere ninguém
export const UNBREAKABLE = new Set(["bedrock", "barrier", "border_block", "deny", "allow", "end_portal_frame"].map(id => `minecraft:${id}`))

const now = () => mc.system.currentTick
const ghosts = new Map() // id do jogador -> { player, since, gone, free, leaving, returning, mode, phaseSince, entered, looking }

export const canVanish = player => !ghosts.has(player.id) && !player.getComponent("minecraft:riding") && player.getProperty("fox:modes") !== "susanoop"

//-----------------SUMIR E VOLTAR------------------------//
/** O corpo entra no olho. eyeOf: função que diz onde fica o olho direito */
export function* vanish(player, eyeOf) {
    const ghost = { player, since: now(), gone: false, free: { ...player.location }, looking: 0 }
    ghosts.set(player.id, ghost)
    presses.set(player.id, now()) // o botão ainda está apertado
    startIntangible(player, Infinity, true)
    player.setProperty(BODY, "puxado")
    lockMovement(player, PULL)
    openPocket()
    sound(player.dimension, "beacon.activate", player.location, 1.5, 0.4)
    for (let tick = 0; tick < PULL; tick += 3) {
        effect(player.dimension, "fox:mk_puxo", eyeOf(player), 2.2)
        yield 3
    }
    if (ghosts.get(player.id) !== ghost) return
    ghost.gone = true
    player.setProperty(BODY, "oculto")
    keepEffects(player)
    sound(player.dimension, "mob.endermen.portal", player.location, 1, 0.5)
}

function keepEffects(player) {
    for (const [name, amplifier] of EFFECTS) player.addEffect(name, 60, { amplifier, showParticles: false })
}

/** O corpo sai do olho: a animação de sumir ao contrário. Até ela acabar, nada o acerta */
function reappear(ghost) {
    const { player } = ghost
    if (!ghost.gone) return finish(ghost) // ainda estava sumindo
    leaveBlocks(ghost)
    ghost.leaving = undefined
    ghost.returning = now() + PULL
    player.setProperty(BODY, "voltando")
    for (const [name] of EFFECTS) player.removeEffect(name)
    lockMovement(player, PULL)
    sound(player.dimension, "beacon.deactivate", player.location, 1.5, 0.6)
    sound(player.dimension, "mob.endermen.portal", player.location, 1, 0.7)
}

function finish(ghost, quiet) {
    const { player } = ghost
    leaveBlocks(ghost)
    ghosts.delete(player.id)
    stopIntangible(player)
    player.setProperty(BODY, "none")
    for (const [name] of EFFECTS) player.removeEffect(name)
    startUseCooldown(player, ITEM, SELF.cooldown)
    if (!quiet) player.onScreenDisplay.setActionBar(msg("§7", t("kamui.solid")))
}

function enterPocket(ghost) {
    const { player } = ghost
    if (insidePocket(player)) return reappear(ghost)
    if (!sendToPocket(player, true)) {
        openPocket()
        return player.onScreenDisplay.setActionBar(msg("§7", t("kamui.opening")))
    }
    ghost.leaving = now() + 10 // o corpo só sai do olho depois de chegar lá
    sound(player.dimension, "mob.endermen.portal", player.location, 1, 0.5)
}

//-----------------A SKILL COM O JOGADOR SUMIDO------------------------//
const presses = new Map() // id do jogador -> tick do último aviso do botão

/** true quando este uso da skill é para voltar, ou para entrar ou sair da outra dimensão, e não para um Kamui novo */
export function takeOver(player) {
    const { id } = player, last = presses.get(id), ghost = ghosts.get(id), returning = !ghost && ownTrip(player)
    // com o botão apertado o jogo repete o aviso: só o primeiro vale
    const repeated = last !== undefined && now() - last < 8
    if (!repeated && !ghost && !returning) return false
    presses.set(id, now())
    if (repeated) return true
    if (returning) {
        // atravessa sem corpo, e ele sai do olho do lado de cá
        ghosts.set(id, { player, since: now(), gone: true, free: { ...player.location }, looking: 0, leaving: now() + 10 })
        startIntangible(player, Infinity, true)
        player.setProperty(BODY, "oculto")
        leavePocket(player)
    } else if (ghost.gone && !ghost.leaving && !ghost.returning) {
        if (ghost.mode) player.onScreenDisplay.setActionBar(msg("§7", t("kamui.inside_block")))
        else if (player.isSneaking) enterPocket(ghost)
        else reappear(ghost)
    }
    return true
}

// Sumido, só a skill dele e o pergaminho funcionam: atacar de dentro do Kamui não vale
mc.world.beforeEvents.itemUse.subscribe(event => {
    const { source, itemStack: { typeId } } = event
    if (typeId.startsWith("fox:") && typeId !== `fox:${ITEM}` && typeId !== "fox:pergaminho" && isHidden(source)) event.cancel = true
})

//-----------------ATRAVESSAR BLOCOS------------------------//
// Só o modo espectador atravessa blocos de verdade, mas nele o jogo não deixa usar itens. Por isso ele dura só
// enquanto o corpo está dentro de um bloco: fora, o jogador volta ao modo dele e a skill responde.
const PASSABLE = /air$|_air$|water$|lava$|(short|tall)_grass$|fern$|bush$|sapling|flower|tulip|orchid|allium|daisy|dandelion|poppy|torch|sign$|banner|carpet$|rail$|vine|snow_layer|button$|lever$|pressure_plate$|:web$|reeds$|wheat$|carrots$|potatoes$|beetroot$|kelp|seagrass|fire$|portal$|wire$|roots$|sprouts$|fungus$|mushroom$|light_block/
const isPassable = block => block.isAir || block.isLiquid || PASSABLE.test(block.typeId)
const CORNERS = [[0, 0], [0.28, 0.28], [0.28, -0.28], [-0.28, 0.28], [-0.28, -0.28]]

function bodyBlocks(player) {
    const dim = player.dimension, { x, y, z } = player.location
    // os pés ficam de fora: em cima de uma laje ou escada, eles já estão dentro do espaço dela
    return [0.6, 1.5].flatMap(high => CORNERS.map(([i, j]) => dim.getBlock({ x: x + i, y: y + high, z: z + j })))
}

// O bloco que o jogador está tentando atravessar: andando contra ele, olhando para baixo agachado ou para cima pulando
function pushedBlock(ghost) {
    const { player } = ghost, dim = player.dimension, feet = player.location, dir = moveDirection(player), pitch = player.getRotation().x
    const hit = (high, way, reach) => dim.getBlockFromRay(up(feet, high), way, { maxDistance: reach, includePassableBlocks: false })?.block
    ghost.looking = player.isSneaking && pitch > 75 || player.isJumping && pitch < -75 ? ghost.looking + 1 : 0
    const block = (dir.x || dir.z) && hit(1.5, { ...dir, y: 0 }, 0.7)
        || ghost.looking > 8 && (pitch > 0 ? hit(0.3, { x: 0, y: -1, z: 0 }, 0.8) : hit(1.6, { x: 0, y: 1, z: 0 }, 1.6))
    return block && !UNBREAKABLE.has(block.typeId) ? block : undefined
}

function crossBlocks(ghost) {
    const { player } = ghost
    if (!ghost.mode) {
        const blocks = bodyBlocks(player)
        if (blocks.every(block => block && isPassable(block))) ghost.free = { ...player.location }
        if (!pushedBlock(ghost)) return
        const mode = player.getGameMode()
        player.setDynamicProperty(SAVED, JSON.stringify({ mode, dim: player.dimension.id, ...ghost.free }))
        Object.assign(ghost, { mode, phaseSince: now(), entered: false })
        player.setGameMode(mc.GameMode.spectator)
        return sound(player.dimension, "mob.endermen.portal", player.location, 0.4, 0.7)
    }
    const blocks = bodyBlocks(player), { min, max } = player.dimension.heightRange
    // nem a rocha-mãe nem as barreiras se atravessam, e não dá para sair por baixo do mundo
    if (player.location.y < min || player.location.y > max || blocks.some(block => block && UNBREAKABLE.has(block.typeId))) return leaveBlocks(ghost)
    if (!blocks.every(block => block && isPassable(block))) return ghost.entered = true
    if (!ghost.entered && (now() - ghost.phaseSince < 15 || pushedBlock(ghost))) return // ainda não entrou
    ghost.free = { ...player.location }
    const ground = player.dimension.getBlock(up(ghost.free, 0.1))
    if (ground && !isPassable(ground)) ghost.free.y = Math.floor(ghost.free.y + 0.1) + 1 // saiu com os pés no chão
    leaveBlocks(ghost)
}

// Volta ao modo de jogo dele, no último lugar livre
function leaveBlocks(ghost) {
    const { player, mode, free } = ghost
    if (!mode) return
    ghost.mode = undefined
    ghost.looking = 0
    const { x, y, z } = player.location
    if (Math.hypot(x - free.x, y - free.y, z - free.z) > 0.05) player.teleport(free)
    player.setGameMode(mode)
    player.setDynamicProperty(SAVED, undefined)
}

//-----------------ENQUANTO DURA------------------------//
function stay(ghost) {
    const { player, since, gone, leaving, returning } = ghost, age = now() - since
    if (!player.isValid()) return ghosts.delete(player.id)
    if (!(player.getComponent("minecraft:health")?.currentValue > 0)) return finish(ghost, true)
    if (returning) return now() >= returning && finish(ghost)
    if (leaving) return now() >= leaving && reappear(ghost)
    if (mangekyouOf(player) !== "obito" || player.getComponent("minecraft:riding") || !gone && age > PULL + 10) return reappear(ghost)
    if (!gone) return
    if (age % 20 === 0) {
        if (SELF.chakra) {
            if (player.getProperty("fox:chakra") <= SELF.chakra) return reappear(ghost)
            chakraDownRate(player, SELF.chakra)
        }
        keepEffects(player)
        openPocket() // deixa a outra dimensão pronta
        player.onScreenDisplay.setActionBar(msg("§5", t(ghost.mode ? "kamui.inside_block" : "kamui.vanished")))
    }
    if (SELF.walls && !insidePocket(player)) crossBlocks(ghost)
}

mc.system.runInterval(() => {
    for (const [id, ghost] of ghosts) {
        try { stay(ghost) } catch (error) {
            console.warn(`[mk_kamui] ${error}`)
            if (!ghost.player.isValid()) ghosts.delete(id)
        }
    }
})

// O corpo, o modo de jogo e o lugar ficam salvos: quem saiu do mundo sumido volta inteiro, e fora dos blocos
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    ghosts.delete(player.id)
    if (player.getProperty(BODY) !== "none") player.setProperty(BODY, "none")
    const saved = player.getDynamicProperty(SAVED)
    if (typeof saved !== "string") return
    const { mode, dim, ...place } = JSON.parse(saved)
    player.setDynamicProperty(SAVED, undefined)
    player.setGameMode(mode)
    if (initialSpawn) player.teleport(place, { dimension: mc.world.getDimension(dim) })
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    ghosts.delete(playerId)
    presses.delete(playerId)
})
