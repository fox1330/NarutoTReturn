import * as mc from "@minecraft/server"
import { effect, sound, startUseCooldown, cooldownOf } from "../jutsus/elements/base.js"
import { DREAM, RETURN, leaveBody, removeBody } from "./gateBody.js"
import { lockMovement } from "./inputLock.js"
import { KURAMA } from "./jinchuuriki.js"
import { tune } from "./loadBalance.js"
import { createPlace, readReturn, saveReturn } from "./places.js"
import { isUnsealed } from "./playerData.js"
import { mountOn } from "./strength.js"
import { msg, t } from "./text.js"

// O portão do selo (dimensions/portao.json): o lugar dentro do jinchuuriki da Kurama. Um salão escuro com água no chão,
// o portão vermelho com o papel do selo e, atrás dele, ela deitada e presa pelas correntes do Kongou Fuusa.
// Entra e sai pelo botão do pergaminho (attributes.js). Quem perde o selo lá dentro volta na hora.
const GATE = { enabled: 1, cooldown: 3 }
tune(["jinchuuriki"], {
    seal_gate_enabled: [GATE, "enabled", { max: 1, integer: true }], seal_gate_cooldown_seconds: [GATE, "cooldown", { max: 3600 }],
})

// Medidas em blocos. O portão fica em z = 0, com o jogador para o lado negativo e ela para o positivo
const FLOOR = 65, CEILING = 56, HALL = 31, CAGE = 42, FRONT = -46, BACK = 80
const at = (x, y, z) => ({ x, y: FLOOR + y, z })
export const SPAWN = at(0, 0, -25)
export const BEAST = at(0, 0, 24.5), PAPER = at(0, 17, -0.12), spotInGate = at

//-----------------CONSTRUÇÃO------------------------//
const RED = "fox:portao_selo", WATER = "fox:agua_selo"
function* build(fill) {
    // fill dos dois lados: o lugar é igual à esquerda e à direita. x1 e x2 contam a partir do meio
    const both = (x1, x2, y1, y2, z1, z2, block) => {
        fill(at(x1, y1, z1), at(x2, y2, z2), block)
        fill(at(-1 - x2, y1, z1), at(-1 - x1, y2, z2), block)
    }
    const across = (x, y1, y2, z1, z2, block) => fill(at(-1 - x, y1, z1), at(x, y2, z2), block)

    // o que tiver sobrado lá dentro sai, em fatias que cabem no limite do jogo
    for (let y = 0; y < CEILING; y += 8) {
        across(HALL - 1, y, y + 7, FRONT + 1, -1, "air")
        for (let z = 0; z < BACK; z += 40) across(CAGE - 1, y, y + 7, z, Math.min(z + 39, BACK - 1), "air")
        yield
    }
    // chão, teto e paredes
    across(CAGE, -2, -2, FRONT, BACK, "bedrock")
    across(CAGE, -1, -1, FRONT, BACK, "polished_deepslate")
    across(CAGE, CEILING, CEILING, FRONT, BACK, "black_concrete")
    yield
    across(CAGE, 0, CEILING - 1, FRONT, FRONT, "deepslate_bricks")
    across(CAGE, 0, CEILING - 1, BACK, BACK, "black_concrete")
    yield
    both(HALL, HALL, 0, CEILING - 1, FRONT, 0, "deepslate_bricks")
    both(CAGE, CAGE, 0, CEILING - 1, 0, BACK, "black_concrete")
    yield
    // colunas e canos nas paredes do salão
    for (let z = FRONT + 6; z < -4; z += 12) {
        both(HALL - 2, HALL - 1, 0, CEILING - 1, z, z + 2, "deepslate_tiles")
        both(HALL - 3, HALL - 3, 0, 1, z - 1, z + 3, "polished_deepslate")
        both(HALL - 3, HALL - 3, 26, 27, z - 1, z + 3, "polished_deepslate")
    }
    for (const [y, size] of [[9, 3], [14, 2], [34, 4]]) {
        both(HALL - size, HALL - 1, y, y + size - 1, FRONT + 1, -4, "cyan_terracotta")
        for (let z = FRONT + 3; z < -5; z += 12) both(HALL - size - 1, HALL - 1, y - 1, y + size, z, z + 1, "gray_concrete")
        yield
    }
    for (const x of [12, 22]) {
        fill(at(x, 0, FRONT + 1), at(x + 2, CEILING - 1, FRONT + 3), "cyan_terracotta")
        fill(at(-3 - x, 0, FRONT + 1), at(-1 - x, CEILING - 1, FRONT + 3), "cyan_terracotta")
        for (const y of [6, 24, 42]) both(x - 1, x + 3, y, y + 1, FRONT + 1, FRONT + 4, "gray_concrete")
    }
    yield
    // a parede em volta do portão
    both(HALL + 1, CAGE, 0, CEILING - 1, -1, 2, "deepslate_bricks")
    across(HALL, 50, CEILING - 1, -1, 2, "deepslate_bricks")
    yield
    // o portão: grades grossas, travessas e batentes. Entre as grades há uma barreira: ela está selada
    across(HALL, 0, 49, 1, 1, "barrier")
    for (const x of [3, 9, 15, 21]) both(x, x + 1, 0, 49, 0, 1, RED)
    across(1, 13, 49, 0, 1, RED)
    both(27, HALL, 0, 49, -2, 3, RED)
    for (const [y1, y2, out] of [[0, 0, 0], [13, 15, 1], [31, 33, 1], [45, 49, 2]]) across(HALL, y1, y2, -out, 1 + out, RED)
    yield
    // a água, por cima do chão que ficou livre. As correntes dela brotam dali
    across(HALL - 4, 0, 0, FRONT + 5, -3, WATER)
    across(CAGE - 1, 0, 0, 4, BACK - 1, WATER)
    yield
    // luz fraca, mais forte no portão e nela
    for (const [y, level] of [[5, 14], [18, 13], [30, 12], [42, 11]]) for (const x of [2, 10, 18, 25]) both(x, x, y, y, -4, -4, `light_block_${level}`)
    for (const z of [-15, -27, -39]) both(24, 24, 7, 7, z, z, "light_block_9")
    for (const [x, y, z, level] of [[7, 4, 11, 11], [0, 14, 12, 11], [14, 8, 26, 11], [0, 16, 34, 10], [24, 5, 48, 8], [0, 1, 24, 12]]) both(x, x, y, y, z, z, `light_block_${level}`)
}

const place = createPlace({
    id: "portao", min: at(-CAGE - 1, -2, FRONT), max: at(CAGE, CEILING, BACK), version: 1, build, fog: "nevoa_portao",
})
export const insideGate = place.contains

// Ela e o papel são entidades: uma de cada, sempre no lugar
const BEAST_TYPE = "fox:kurama_selada", PAPER_TYPE = "fox:selo_portao"
const all = type => place.dimension().getEntities({ type })
/** Arruma o cenário: ela deitada atrás das grades e o papel no portão */
export function setScenery(player) {
    const loose = isUnsealed(player) // com o selo solto (unseal.js) não há papel, e as correntes estão no chão
    for (const [type, spot] of [[BEAST_TYPE, BEAST], [PAPER_TYPE, PAPER]]) {
        let [entity, ...extra] = all(type)
        // o papel arrancado não volta: é posto um novo
        if (type === PAPER_TYPE && entity && (loose || entity.getProperty("fox:solto"))) { extra.push(entity); entity = undefined }
        for (const other of extra) other.remove()
        if (type === PAPER_TYPE && loose) continue
        entity ??= place.dimension().spawnEntity(type, spot)
        entity.teleport(spot, { rotation: { x: 0, y: 180 } })
    }
    loosenBeast(loose)
}
/** As correntes dela voltam para o chão (true) ou a prendem de novo */
export function loosenBeast(loose) { for (const beast of all(BEAST_TYPE)) beast.setProperty("fox:solta", loose) }
/** Tira a Kurama deitada, para dar lugar à que luta (kuramaTrial.js) */
export function hideBeast() { for (const beast of all(BEAST_TYPE)) beast.remove() }
export const gateDimension = () => place.dimension()
/** O papel do selo se solta do portão, cai queimando e some */
export function dropPaper() {
    for (const paper of all(PAPER_TYPE)) {
        paper.setProperty("fox:solto", true)
        mc.system.runTimeout(() => { if (paper.isValid()) paper.remove() }, 50)
    }
}

//-----------------ENTRAR E SAIR------------------------//
const now = () => mc.system.currentTick
const COOLDOWN = "portao_selo"
const entering = new Map() // id do jogador -> tick em que desiste de esperar o lugar carregar
const arrived = new Map() // id do jogador -> tick em que entrou

export const canOpenGate = player => GATE.enabled > 0 && (KURAMA.isHolder(player) || insideGate(player))
/** Deixa o lugar carregando: chamado ao abrir o pergaminho, para a entrada ser rápida */
export const prepareGate = () => place.open()

const NIGHT = { red: 0, green: 0, blue: 0 }
const black = (player, hold, fadeColor = NIGHT) => { try { player.camera.fade({ fadeColor, fadeTime: { fadeInTime: 0.6, holdTime: hold, fadeOutTime: 0.9 } }) } catch { } }

/** O botão do pergaminho: entra, ou sai se já estiver lá */
export function toggleGate(player) {
    if (!canOpenGate(player) || entering.has(player.id)) return
    if (player.getDynamicProperty(DREAM) !== undefined) return player.onScreenDisplay.setActionBar(msg("§c", t("gate.failed"))) // preso num genjutsu (dreamWorld.js)
    if (insideGate(player)) return leave(player)
    const missing = cooldownOf(player, COOLDOWN)
    if (missing > 0) return player.onScreenDisplay.setActionBar(msg("§7", t("cooldown", Math.ceil(missing / 20))))
    if (mountOn(player)) return player.sendMessage(msg("§c", t("error.riding")))
    place.open()
    entering.set(player.id, now() + 600)
    sound(player.dimension, "mob.warden.heartbeat", player.location, 1.5, 0.7)
}

function arrive(player) {
    saveReturn(player, RETURN)
    black(player, 0.7)
    mc.system.runTimeout(() => {
        if (!player.isValid() || player.getComponent("minecraft:health").currentValue <= 0) return player.isValid() && player.setDynamicProperty(RETURN, undefined)
        try {
            setScenery(player)
            leaveBody(player) // o corpo dele fica no mundo (gateBody.js)
            arrived.set(player.id, now())
            player.teleport(SPAWN, { dimension: place.dimension(), rotation: { x: -8, y: 0 } })
            sound(place.dimension(), "drip.water.pointed_dripstone", SPAWN, 2, 0.6)
        } catch (error) {
            console.warn(`[portao] ${error}`)
            player.setDynamicProperty(RETURN, undefined)
            removeBody(player)
        }
    }, 14)
}

export { leave as leaveGate }
/** color e hold: a tela enquanto ele volta. arrive: o que fazer quando ele já estiver no mundo */
function leave(player, { color, hold = 0.4, arrive } = {}) {
    const back = readReturn(player, RETURN)
    startUseCooldown(player, COOLDOWN, GATE.cooldown)
    black(player, hold, color)
    mc.system.runTimeout(() => {
        if (!player.isValid() || !insideGate(player)) return
        // sem o ponto guardado (não deveria acontecer), volta para onde renasce
        const spawn = player.getSpawnPoint() ?? { ...mc.world.getDefaultSpawnLocation(), dimension: mc.world.getDimension("overworld") }
        const { location, dimension, rotation } = back ?? { location: { x: spawn.x + 0.5, y: Math.min(spawn.y, 320), z: spawn.z + 0.5 }, dimension: spawn.dimension }
        removeBody(player)
        player.teleport(location, { dimension, rotation })
        arrived.delete(player.id)
        player.setDynamicProperty(RETURN, undefined)
        if (arrive) mc.system.runTimeout(() => { if (player.isValid()) arrive() }, 8)
    }, 14)
}
KURAMA.onFreed(player => { if (insideGate(player)) leave(player) })

//-----------------ENQUANTO ESTÁ LÁ------------------------//
const lastSpot = new Map() // id do jogador -> onde ele pisou por último
function ripples(player) {
    const { dimension: dim, location: pos } = player, before = lastSpot.get(player.id) ?? pos, surface = FLOOR + 0.2
    lastSpot.set(player.id, pos)
    if (pos.y < FLOOR + 0.3 && Math.hypot(pos.x - before.x, pos.z - before.z) > 0.25) {
        effect(dim, "fox:po_onda", { ...pos, y: surface }, 0.9)
        sound(dim, "random.swim", pos, 0.18, 1.3 + Math.random() * 0.3)
    }
    if (Math.random() < 0.45) { // gotas que caem do teto
        const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 11, spot = { x: pos.x + Math.cos(a) * r, y: surface, z: pos.z + Math.sin(a) * r }
        if (Math.abs(spot.x) > HALL - 4 || spot.z < FRONT + 5 || (spot.z > -3 && spot.z < 4)) return
        effect(dim, "fox:po_gota", spot, 1)
        mc.system.runTimeout(() => {
            effect(dim, "fox:po_onda", spot, 0.6)
            sound(dim, "drip.water.pointed_dripstone", spot, 0.7, 0.7 + Math.random() * 0.3)
        }, 12)
    }
    if (Math.random() < 0.02) sound(dim, "mob.ravager.ambient", BEAST, 3, 0.45)
}

function watch(player) {
    const until = entering.get(player.id)
    if (until !== undefined) {
        lockMovement(player, 8)
        if (place.ready()) {
            entering.delete(player.id)
            return arrive(player)
        }
        if (now() > until) {
            entering.delete(player.id)
            return player.onScreenDisplay.setActionBar(msg("§c", t("gate.failed")))
        }
        return player.onScreenDisplay.setActionBar(msg("§6", t("gate.opening")))
    }
    if (!insideGate(player)) {
        // a troca de dimensão demora um pouco; depois disso, ele saiu de outro jeito
        if (player.getDynamicProperty(RETURN) !== undefined && now() - (arrived.get(player.id) ?? now()) > 200) player.setDynamicProperty(RETURN, undefined)
        return
    }
    arrived.set(player.id, arrived.get(player.id) ?? now())
    place.open() // continua carregado; quem entra no mundo já aqui dentro também o carrega
    if (!KURAMA.isHolder(player) && now() % 40 < 5) return leave(player)
    if (player.location.y < FLOOR - 6) player.teleport(SPAWN, { rotation: { x: 0, y: 0 } })
    if (now() - arrived.get(player.id) < 100) player.onScreenDisplay.setActionBar(msg("§6", t("gate.leave")))
    ripples(player)
}
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        try { watch(player) } catch (error) { console.warn(`[portao] ${error}`) }
    }
}, 5)

// Ninguém desmonta o portão nem o salão
mc.world.beforeEvents.playerBreakBlock.subscribe(event => { if (insideGate(event.player)) event.cancel = true })

mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn || insideGate(player)) return
    player.setDynamicProperty(RETURN, undefined) // morreu lá dentro e renasceu fora
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => { for (const map of [entering, arrived, lastSpot]) map.delete(playerId) })
