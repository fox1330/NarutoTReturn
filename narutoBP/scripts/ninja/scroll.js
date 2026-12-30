import * as mc from "@minecraft/server"
import { applyHealth, forgetHealth, isBorn, prepareAttributes } from "./playerData.js"
import { openAttributes } from "./attributes.js"
import { openSusanoo, toggleForm } from "./forms.js"
import { inSusanoo } from "./perfectSusanoo.js"

export const SCROLL = "fox:pergaminho"
const SLOT = 8 // slot 9 da hotbar

function newScroll() {
    const item = new mc.ItemStack(SCROLL, 1)
    item.lockMode = mc.ItemLockMode.slot // não pode ser movido nem dropado
    item.keepOnDeath = true
    return item
}

export function ensureScroll(player) {
    const backpack = player.getComponent("minecraft:inventory")?.container
    if (!backpack) return
    for (let i = 0; i < backpack.size; i++) { // cópias pegas no criativo ou por comando
        if (i !== SLOT && backpack.getItem(i)?.typeId === SCROLL) backpack.setItem(i, undefined)
    }
    const current = backpack.getItem(SLOT)
    if (current?.typeId === SCROLL && current.lockMode === mc.ItemLockMode.slot && current.keepOnDeath) return

    backpack.setItem(SLOT, newScroll())
    if (!current || current.typeId === SCROLL) return
    // o que estava no slot 9 vai para outro lugar da mochila, ou para o chão se ela estiver cheia
    const leftover = backpack.addItem(current)
    if (leftover) player.dimension.spawnItem(leftover, player.location)
}

mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack.typeId !== SCROLL) return
    // no susanoo perfeito, sempre abre a tela com o botão de destransformar: agachar tira do assento e não serve de atalho.
    // Fora dele, agachado transforma ou destransforma, e em pé abre o pergaminho
    mc.system.run(() => {
        if (inSusanoo(source)) openSusanoo(source, () => openAttributes(source))
        else if (source.isSneaking) toggleForm(source)
        else openAttributes(source)
    })
})

mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    forgetHealth(player.id) // quem morreu volta com a vida cheia, não com a parte que tinha
    if (!isBorn(player)) return
    prepareAttributes(player)
    ensureScroll(player)
    if (!initialSpawn) mc.system.runTimeout(() => player.isValid() && applyHealth(player, true), 5)
})

// Repõe o item e a vida extra se algo os tirar (/clear, leite)
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        if (!isBorn(player)) continue
        ensureScroll(player)
    }
}, 20)
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) if (isBorn(player)) applyHealth(player)
}, 5)
