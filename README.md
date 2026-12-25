# Cinematic Engine

Синематик-движок на three.js: ролик описывается в JSON, кадр зависит только от времени.

    npm install
    npm run edit                                        # редактор: http://127.0.0.1:5180
    node render.mjs films/demo/film.json --test         # проверка перемотки и скорости
    node render.mjs films/demo/film.json --sheet        # контрольный лист кадров
    node render.mjs films/demo/film.json --video out/demo.mp4 --sub 4

    node test-editor.mjs                                # проверка редактора

- `src/` движок, `channels/<канал>/channel.json` вид канала, `films/<ролик>/film.json` сценарий съёмки.
- Вид собирается слоями: движок → канал → площадка → план.
- Свой шейдер цвета: поле `look.shader`. Свой шейдер материала: поле `shader` у объекта. Примеры в `assets/shaders`.
- Модели `.glb` перетаскиваются в окно редактора.

Часть кода оптики и атмосферы взята из [threejs-cinematic-skill-for-agents](https://github.com/michaelheina/threejs-cinematic-skill-for-agents) (MIT), текст лицензии в `LICENSES/`. Шрифты: SIL Open Font License.
