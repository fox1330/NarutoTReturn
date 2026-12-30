import * as mc from "@minecraft/server"
import { isJutsu, equipped } from "./jutsuChoice.js"
import { msg, t } from "./text.js"

// Agachar duas vezes troca a hotbar pelos jutsus escolhidos no pergaminho, e de novo devolve os itens.
//
// Os itens ficam num segundo inventário: uma entidade invisível (fox:cofre) salva como estrutura do mundo.
// Assim eles mantêm encantamentos, nomes e conteúdo, e sobrevivem a sair do mundo e fechar o jogo.
// Nada sai da hotbar antes de o cofre salvo ser aberto e conferido.
export const PLACES = 8 // o slot 9 é do pergaminho
const VAULT = "fox:cofre"
const TAP = 9 // ticks entre uma agachada e outra
const PROPERTY = "fox:hotbar_guardada"

const keyOf = player => `fox:hotbar_${player.id.replace("-", "n")}`
const backpackOf = player => player.getComponent("minecraft:inventory")?.container
export const holdingJutsus = player => player.getDynamicProperty(PROPERTY) === true
const notify = (player, color, key) => player.onScreenDisplay.setActionBar(msg(color, t(`hotbar.${key}`)))

//-----------------COFRE------------------------//
// Lugar no topo do mundo, acima do jogador, sem nenhuma outra entidade que pudesse ser salva junto
function emptySpot(player) {
    const { x, z } = player.location, dim = player.dimension
    for (let drop = 3; drop <= 27; drop += 6) {
        const spot = { x: Math.floor(x) + 0.5, y: dim.heightRange.max - drop, z: Math.floor(z) + 0.5 }
        if (!dim.getEntities({ location: spot, maxDistance: 3 }).length) return spot
    }
    throw new Error("no room for the vault")
}
const corner = ({ x, y, z }) => ({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) })

function saveVault(player, items) {
    const dim = player.dimension, spot = emptySpot(player), key = keyOf(player)
    const vault = dim.spawnEntity(VAULT, spot)
    try {
        const inside = vault.getComponent("minecraft:inventory").container
        items.forEach((item, i) => inside.setItem(i, item))
        mc.world.structureManager.delete(key)
        mc.world.structureManager.createFromWorld(key, dim, corner(spot), corner(spot), {
            includeBlocks: false, includeEntities: true, saveMode: mc.StructureSaveMode.World,
        })
    } finally {
        vault.remove()
    }
}

// Devolve os itens salvos, ou undefined se o cofre não abriu. A cópia salva continua existindo
async function readVault(player) {
    const dim = player.dimension, spot = emptySpot(player)
    mc.world.structureManager.place(keyOf(player), dim, corner(spot), { includeBlocks: false, includeEntities: true })
    for (let wait = 0; wait < 10; wait++) {
        const vaults = dim.getEntities({ type: VAULT, location: spot, maxDistance: 3 })
        if (vaults.length) {
            try {
                const inside = vaults[0].getComponent("minecraft:inventory").container
                return Array.from({ length: PLACES }, (_, i) => inside.getItem(i))
            } finally {
                for (const vault of vaults) vault.remove()
            }
        }
        await mc.system.waitTicks(1)
    }
}

const sameItem = (a, b) => a?.typeId === b?.typeId && a?.amount === b?.amount && a?.nameTag === b?.nameTag
const readHotbar = backpack => Array.from({ length: PLACES }, (_, i) => backpack.getItem(i))
const sameItems = (a, b) => a.every((item, i) => sameItem(item, b[i]))

//-----------------TROCA------------------------//
function newJutsuItem({ id }) {
    const item = new mc.ItemStack(`fox:${id}`, 1)
    item.lockMode = mc.ItemLockMode.slot
    item.keepOnDeath = true
    return item
}

const isJutsuSlot = item => item.lockMode === mc.ItemLockMode.slot && isJutsu(item.typeId)

// Põe os jutsus escolhidos nos slots. Devolve o que o jogador tinha pego do chão nesse meio-tempo
function putJutsus(player, backpack) {
    const pickedUp = readHotbar(backpack).filter(item => item && !isJutsuSlot(item)), jutsus = equipped(player)
    for (let i = 0; i < PLACES; i++) backpack.setItem(i, jutsus[i] && newJutsuItem(jutsus[i]))
    return pickedUp
}

function storeInBackpack(player, backpack, items) {
    for (const item of items) {
        const leftover = backpack.addItem(item)
        if (leftover) player.dimension.spawnItem(leftover, player.location)
    }
}

// Chamado quando a escolha muda com os jutsus na mão
export function updateJutsus(player) {
    if (!holdingJutsus(player) || busy.has(player.id) || !equipped(player).length) return // sem nenhum, a conferência devolve os itens
    const backpack = backpackOf(player)
    storeInBackpack(player, backpack, putJutsus(player, backpack))
}

async function showJutsus(player) {
    const backpack = backpackOf(player), items = readHotbar(backpack)
    saveVault(player, items)
    const savedItems = await readVault(player)
    if (!player.isValid()) return
    if (!savedItems || !sameItems(items, savedItems)) {
        console.warn("[hotbar] the vault did not match; nothing was swapped")
        return notify(player, "§c", "not_stored")
    }
    // se a hotbar mudou enquanto o cofre abria, a cópia já não vale
    if (!sameItems(items, readHotbar(backpack))) return notify(player, "§e", "items_changed")

    player.setDynamicProperty(PROPERTY, true)
    putJutsus(player, backpack) // os itens que estavam aqui já estão no cofre
    notify(player, "§d", "jutsus")
    player.playSound("respawn_anchor.charge", { pitch: 0.7 })
}

async function returnItems(player) {
    const backpack = backpackOf(player), savedItems = await readVault(player)
    if (!player.isValid()) return
    if (!savedItems) return notify(player, "§c", "not_opened")

    // o que foi pego do chão com os jutsus na mão vai para a mochila
    const pickedUp = readHotbar(backpack).filter(item => item && !isJutsuSlot(item))
    player.setDynamicProperty(PROPERTY, undefined)
    savedItems.forEach((item, i) => backpack.setItem(i, item))
    mc.world.structureManager.delete(keyOf(player))
    storeInBackpack(player, backpack, pickedUp)
    notify(player, "§7", "items_back")
    player.playSound("armor.equip_generic")
}

const busy = new Set() // uma troca por vez para cada jogador
async function swap(player, action) {
    const { id } = player
    if (busy.has(id)) return
    busy.add(id)
    try {
        await action(player)
    } catch (error) {
        console.warn(`[hotbar] ${error}`)
        if (player.isValid()) notify(player, "§c", "cannot_swap")
    } finally {
        busy.delete(id)
    }
}

//-----------------AGACHAR DUAS VEZES------------------------//
const taps = new Map() // id do jogador -> { agachado, ultimo }

function detectTap(player) {
    const before = taps.get(player.id) ?? { sneaking: false, latest: -100 }
    const now = mc.system.currentTick, sneaking = player.isSneaking
    let { latest } = before
    if (sneaking && !before.sneaking) {
        const double = now - latest <= TAP
        latest = double ? -100 : now
        // voando ou montado, agachar já serve para descer
        if (double && !player.isFlying && !player.getComponent("minecraft:riding")) {
            if (holdingJutsus(player)) swap(player, returnItems)
            else if (equipped(player).length) swap(player, showJutsus)
            else notify(player, "§e", "pick_jutsus")
        }
    }
    taps.set(player.id, { sneaking, latest })
}

mc.system.runInterval(() => {
    const check = mc.system.currentTick % 20 === 0
    for (const player of mc.world.getAllPlayers()) {
        if (player.getComponent("minecraft:health").currentValue <= 0) continue
        detectTap(player)
        // ficou sem nenhum jutsu, ou morreu, com eles na mão: devolve os itens
        if (check && holdingJutsus(player) && (!equipped(player).length || diedHolding.has(player.id))) {
            swap(player, async p => {
                await returnItems(p)
                if (!holdingJutsus(p)) diedHolding.delete(p.id)
            })
        } else if (check && holdingJutsus(player)) {
            // ganhou ou perdeu algum (entrou no manto 4 ou saiu dele, trocou de elemento, tirou o rinnegan): refaz a hotbar
            const expected = equipped(player).slice(0, PLACES).map(({ id }) => `fox:${id}`)
            const currentItems = readHotbar(backpackOf(player)).flatMap(item => item && isJutsuSlot(item) ? [item.typeId] : [])
            if (expected.length !== currentItems.length || currentItems.some(id => !expected.includes(id))) updateJutsus(player)
        }
    }
})

const diedHolding = new Set()
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!initialSpawn && holdingJutsus(player)) diedHolding.add(player.id)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    taps.delete(playerId)
    diedHolding.delete(playerId)
})
