# La charla y el mapa del arnés

Material para contarle el arnés a otros: la charla «Cómo construimos con el arnés» y el mapa interactivo. Son páginas
HTML de un solo archivo: se abren en el navegador, sin servidor, desde la copia del arnés que ya tenés instalada.

```
~/.claude/tycon-harness/docs/charla/index.html
~/.claude/tycon-harness/docs/charla/mapa-del-arnes.html
```

Cada página tiene un selector ES | EN arriba. En GitHub el enlace muestra el código de la página, no la página.

| Archivo | Qué es |
|---|---|
| [index.html](index.html) | La charla completa, por módulos, para leer de corrido |
| [index-slides.html](index-slides.html) | La misma charla en diapositivas, para presentarla |
| [mapa-del-arnes.html](mapa-del-arnes.html) | El mapa del arnés en bloques: de dónde entra el trabajo, las etapas en orden y quién vigila cada una |
| [guion.md](guion.md) | El guion de lo que se dice en cada diapositiva |
| [elevator-pitch.md](elevator-pitch.md) | El arnés en un minuto |
| [tycon-harness-speech-en.jpg](tycon-harness-speech-en.jpg) | El póster del video principal, en inglés (el de castellano va adentro de la página) |

## Qué es de ejemplo

El caso de la charla —los 58 errores que se cazaron en la spec en tres días, sin escribir código— es real. Su dominio
(acá, una planta de alimentos), los requisitos, la arquitectura y la historia que se abren con «ver un ejemplo» son de
ejemplo, igual que los nombres de las clases y de las pruebas.

## Sin conexión

La página anda sin conexión, salvo los videos y la tipografía del mapa: los videos de los módulos se bajan de GitHub y
las letras del mapa, de Google Fonts. El video principal («Qué es TYCON Harness») no viaja en el repo: en su lugar se ve
el póster, y la versión completa para leer está abajo.

## De dónde sale y cómo se actualiza

Las páginas son una COPIA de la charla del repo de mantenimiento del arnés, con el caso de un cliente y los nombres del
equipo reemplazados. No se generan desde este repo: para actualizarlas se copia la versión nueva y se repiten los
reemplazos, en el texto y en su par del diccionario incrustado al final de cada página. El diccionario busca el inglés
por el texto exacto en castellano, así que un texto cambiado sin su clave deja ese párrafo sin traducir. Antes de
commitear, el detector de publicación y los controles del commit miran que no vuelva ningún nombre.
