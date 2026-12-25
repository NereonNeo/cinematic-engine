# Cinematic Engine

Синематик-движок на three.js: ролик описывается в JSON, кадр зависит только от времени.

    npm install
    npm run edit                                        # редактор: http://127.0.0.1:5180
    node render.mjs films/demo/film.json --test         # проверка перемотки и скорости
    node render.mjs films/demo/film.json --sheet        # контрольный лист кадров
    node render.mjs films/demo/film.json --video out/demo.mp4 --sub 4

    node render.mjs films/showreel/film.json --video out/showreel.mp4 --sub 6   # показ возможностей
    node test-editor.mjs                                # проверка редактора

- `src/` движок, `channels/<канал>/channel.json` вид канала, `films/<ролик>/film.json` сценарий съёмки.
- Вид собирается слоями: движок → канал → площадка → план.
- Свой шейдер цвета: поле `look.shader`. Свой шейдер материала: поле `shader` у объекта. Примеры в `assets/shaders`.
- Объёмные облака: `look.clouds.volume: true`, `cover` – доля закрытого неба. Небо считается один раз на план; `live: true` или анимированное солнце пересчитывают его каждый кадр, это намного дольше. Камера должна быть ниже `base`.
- Ветер: `look.wind` (`speed` м/с, `dir` азимут «куда дует», `gust` порывы). Качает деревья, траву и флаги, гонит облака. У посадок сила меняется полем `sway`.
- Автоэкспозиция: `look.grade.auto` от 0 до 1, целевая яркость `key`, привыкание `adapt` в секундах.
- Отражения: объекты `water` (`waves`, `shore`) и `floor` (`rough`, `mirror`, `puddles`, `rain`, `tile`). На площадку одна высота зеркала.
- Свет: у `light` есть `shadow: true` (тени от ламп и прожекторов), `spot` – угол луча, `beam` – видимый луч в воздухе, до четырёх сразу.
- Озёра в рельефе: `ground.lakes: [[x, z, радиус, глубина]]`. Камера над водой: `camera.abs: true`, тогда Y считается от нуля.
- Повтор объекта рядом или кольцом: `repeat: { n, step }` или `{ n, radius }`.
- Модели `.glb` перетаскиваются в окно редактора.

Часть кода оптики и атмосферы взята из [threejs-cinematic-skill-for-agents](https://github.com/michaelheina/threejs-cinematic-skill-for-agents) (MIT), текст лицензии в `LICENSES/`. Шрифты: SIL Open Font License.
