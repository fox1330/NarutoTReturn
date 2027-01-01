import * as mc from "@minecraft/server"
import { canAbsorb } from "./absorb.js"
import { isHidden } from "./intangible.js"
import { tune } from "./loadBalance.js"
import { isSealing } from "./seals.js"
import { bodyOf, heightOf } from "./strength.js"
import { msg, t } from "./text.js"

// Gunbai, o leque do Madara. Bater com ele na mão soma dano ao golpe (modes.js). Usar ergue o leque por um instante
// (Uchiha Gaeshi), e os jutsus que chegam pela frente voltam para quem os lançou:
//   - os que voam dão meia-volta: cada um pergunta por fanOnPath onde ele anda, e turnBack o vira. A partir daí, tudo o que ele faz
//     roda dentro de asReturned, e é como se fosse de quem o devolveu: fere quem o lançou, e não quem está com o leque;
//   - nos outros, o dano que iria para quem está com o leque vai para quem usou o jutsu (sendBack, em ninja/combat.js e boss/common.js).
// O que o Caminho Preta não absorve (absorb.js) também não volta, fora os bastões negros, que são arremessados.
const ITEM = "fox:gunbai", COOLDOWN = "gunbai", DEFAULT_COOLDOWN = 4 // segundos, igual ao do items/armas/gunbai.json
// damage: somado a cada golpe, depois de todos os aumentos. guard: ticks com o leque erguido. reach: blocos em volta do corpo.
// angle: a abertura da guarda, em graus (180 = tudo o que vem da frente). returned: % do dano com que o jutsu volta
const GUNBAI = { damage: 10, guard: 30, cooldown: DEFAULT_COOLDOWN, reach: 2.5, angle: 180, returned: 100 }
tune(["weapons", "Gunbai"], {
    extra_hit_damage: [GUNBAI, "damage"], reflect_seconds: [GUNBAI, "guard", { min: 0.1, max: 60, x: 20 }], reflect_cooldown_seconds: [GUNBAI, "cooldown", { max: 3600 }],
    reflect_distance: [GUNBAI, "reach", { min: 0.5, max: 10 }], reflect_angle: [GUNBAI, "angle", { min: 10, max: 360 }], reflected_damage_percent: [GUNBAI, "returned", { max: 1000 }],
})

export const holdsGunbai = player => player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId === ITEM
/** Quanto a arma na mão soma a um golpe corpo a corpo */
export const weaponDamage = player => holdsGunbai(player) ? GUNBAI.damage : 0

//-----------------DE QUEM É O GOLPE------------------------//
// O jutsu devolvido que está agindo neste instante: { owner: id de quem o lançou, by: quem o devolveu }
let returned
export const currentReturn = () => returned
/** Roda act como parte de um jutsu devolvido. state: o que turnBack deu, ou undefined se ele não foi devolvido */
export function asReturned(state, act) {
    const before = returned
    returned = state
    try { return act() } finally { returned = before }
}
/** Quem está ferindo de verdade: quem devolveu o jutsu, ou o próprio dono */
export const attackerOf = owner => returned && returned.owner === owner.id && returned.by.isValid() ? returned.by : owner
/** O dano do golpe de agora, já com o que o leque muda nele. back: ele acaba de voltar em sendBack */
export const returnedPower = (damage, back = false) => returned || back ? damage * GUNBAI.returned / 100 : damage

//-----------------A GUARDA------------------------//
const guards = new Map() // id do jogador -> { player, until, slot, lastSwing }
const readyAt = new Map() // id do jogador -> tick em que pode erguer de novo
const middleOf = entity => ({ ...entity.location, y: entity.location.y + 1 })
const normalize = v => {
    const size = Math.hypot(v.x, v.y, v.z) || 1
    return { x: v.x / size, y: v.y / size, z: v.z / size }
}
const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const plus = (a, b, scale = 1) => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale })
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z

const isAlive = player => player.isValid() && (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0
function guardOf(entity) {
    const guard = guards.get(entity.id)
    return guard && mc.system.currentTick < guard.until && isAlive(guard.player) && !isHidden(guard.player) ? guard : undefined
}
const faces = (player, toward) => dot(player.getViewDirection(), normalize(toward)) >= Math.cos(GUNBAI.angle * Math.PI / 360) - 1e-6

const play = (player, name, controller) => { try { player.playAnimation(`animation.player.gunbai_${name}`, { controller, blendOutTime: 0 }) } catch { } }
function sound(dim, name, pos, volume, pitch) {
    try { dim.playSound(name, pos, { volume, pitch }) } catch { }
}
function wind(dim, name, pos, size, dir) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", size)
    vars.setColorRGB("variable.cor", { red: 0.9, green: 0.95, blue: 1 })
    for (const axis of ["x", "y", "z"]) vars.setFloat(`variable.d${axis}`, dir[axis])
    try { dim.spawnParticle(name, pos, vars) } catch { } // chunk não carregado; é só visual
}

function raise(player) {
    const now = mc.system.currentTick, { id, dimension: dim } = player
    guards.set(id, { player, until: now + GUNBAI.guard, slot: player.selectedSlotIndex, lastSwing: -100 })
    readyAt.set(id, now + Math.round(GUNBAI.cooldown * 20))
    const cool = () => { if (player.isValid()) player.startItemCooldown(COOLDOWN, Math.round(GUNBAI.cooldown * 20)) }
    cool()
    if (GUNBAI.cooldown !== DEFAULT_COOLDOWN) mc.system.run(cool) // o jogo põe a do item por cima desta
    play(player, "guarda", "gunbai")
    sound(dim, "mob.enderdragon.flap", player.location, 1, 1.5)
    const aim = player.getViewDirection()
    wind(dim, "fox:ve_anel", plus(middleOf(player), aim, 1.4), 0.5, aim)
}

function lower(id) {
    const guard = guards.get(id)
    guards.delete(id)
    if (guard?.player.isValid()) play(guard.player, "baixa", "gunbai")
}

// O leque bate no jutsu: o tranco no braço e o vento que sai para onde ele volta
function swing(guard, pos, dir) {
    const now = mc.system.currentTick, { player } = guard, dim = player.dimension
    if (now - guard.lastSwing < 4) return // uma rajada acerta a cada tick
    guard.lastSwing = now
    play(player, "devolve", "gunbai_golpe")
    wind(dim, "fox:ve_anel", pos, 1.1, dir)
    wind(dim, "fox:ve_anel", plus(pos, dir, 1.5), 0.7, dir)
    for (let i = 0; i < 4; i++) wind(dim, "fox:ve_lufada", pos, 1, normalize({ x: dir.x + (Math.random() - 0.5) * 0.7, y: dir.y + (Math.random() - 0.5) * 0.7, z: dir.z + (Math.random() - 0.5) * 0.7 }))
    sound(dim, "item.shield.block", pos, 1.4, 0.7)
    sound(dim, "mob.breeze.shoot", pos, 1.6, 0.8)
}

//-----------------O QUE VOLTA------------------------//
const THROWN = new Set(["rin_bastoes"])
const canReturn = jutsu => THROWN.has(jutsu) || canAbsorb(jutsu)

/**
 * Quem está com o leque erguido no caminho de um jutsu que voa, neste passo. owner: de quem o jutsu é agora. margin: tamanho dele.
 * jutsu (opcional): id, para deixar passar os que não voltam
 */
export function fanOnPath(dim, pos, dir, length, owner, margin = 0, jutsu = "") {
    if (!guards.size || !canReturn(jutsu)) return // é chamado a cada passo: quase sempre não há ninguém
    for (const { player } of [...guards.values()]) {
        if (!guardOf(player) || player.id === owner.id || player.dimension.id !== dim.id) continue
        const middle = middleOf(player), gap = minus(middle, pos), along = dot(gap, dir), reach = GUNBAI.reach + margin
        if (along < 0 || !faces(player, { x: -dir.x, y: -dir.y, z: -dir.z })) continue // já passou, ou vem pelas costas
        const nearest = plus(pos, dir, Math.min(along, length)), d = minus(middle, nearest)
        if (Math.hypot(d.x, d.y, d.z) > reach) continue
        const size = Math.hypot(gap.x, gap.y, gap.z)
        if (size > 1 && dim.getBlockFromRay(pos, normalize(gap), { maxDistance: size - 0.5, includePassableBlocks: false })) continue // atrás de uma parede
        return player
    }
}

/**
 * Vira o jutsu para quem o lançou. dir é mudado aqui mesmo. owner: quem o usou. shooter: de quem ele é agora (outro, se ele já tinha voltado).
 * Devolve o estado para asReturned
 */
export function turnBack(player, owner, shooter, pos, dir) {
    let back = { x: -dir.x, y: -dir.y, z: -dir.z }
    if (shooter.isValid() && shooter.dimension.id === player.dimension.id) {
        const body = bodyOf(shooter), feet = body.location
        back = normalize(minus({ ...feet, y: feet.y + Math.min(heightOf(body) / 2, 2) }, pos)) // nos gigantes, na altura das pernas
    }
    Object.assign(dir, back)
    swing(guards.get(player.id), pos, dir)
    return { owner: owner.id, by: player }
}

/** true se o alvo está com o leque erguido e virado para quem ataca */
export const isGuarded = (target, jutsu, attacker) => !!guards.size && !!guardOf(target) && canReturn(jutsu) && attacker.isValid() && attacker.id !== target.id
    && attacker.dimension.id === target.dimension.id && faces(target, minus(attacker.location, target.location))

/** O mesmo, para o golpe que volta: também mexe o leque. Quem perguntou precisa ferir attacker no lugar do alvo */
export function sendBack(target, jutsu, attacker) {
    if (!isGuarded(target, jutsu, attacker)) return false
    const dir = normalize(minus(attacker.location, target.location))
    swing(guards.get(target.id), plus(middleOf(target), dir, 1.2), dir)
    return true
}

//-----------------USO------------------------//
mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack.typeId !== ITEM || guards.has(source.id) || isHidden(source) || isSealing(source) || !isAlive(source)) return
    const missing = (readyAt.get(source.id) ?? 0) - mc.system.currentTick
    if (missing > 0) return source.onScreenDisplay.setActionBar(msg("§7", t("cooldown", Math.ceil(missing / 20))))
    raise(source)
})

mc.system.runInterval(() => {
    for (const [id, guard] of guards) {
        const { player, slot } = guard
        if (!guardOf(player) || player.selectedSlotIndex !== slot) lower(id) // acabou o tempo, ou trocou de item
    }
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    guards.delete(playerId)
    readyAt.delete(playerId)
})
