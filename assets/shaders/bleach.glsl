// Пример своего шейдера цвета: подключается полем look.shader. Картинка суше и контрастнее.
vec3 custom(vec3 c, vec2 uv, float t){
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return mix(c, mix(vec3(l), c*l*2.0, 0.55), 0.45);
}
