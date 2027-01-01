// Quem está carregando a transformação de um manto: até o estouro não usa jutsus, não dá dash e não troca de forma
const rising = new Set() // ids dos jogadores
export const isRising = player => rising.has(player.id)
export const setRising = (id, active) => active ? rising.add(id) : rising.delete(id)
