# Sesión fresca para implementar una historia

Implementar una historia (el pipeline) arranca en una sesión nueva o después de `/clear`. Si la conversación ya lleva
trabajo sustancial de otra cosa, recomendá una sesión nueva ANTES de arrancar; la persona decide. Por qué: cada
respuesta relee todo el contexto acumulado, y una corrida en una sesión larga cuesta varias veces más y puede tener que
compactar a mitad de camino. El estado de la historia no vive en la conversación: no se pierde nada al cambiar de sesión.
