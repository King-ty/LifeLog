// Small synchronous messages only. The separate card module does not need
// a repository path, trust directory, network access or WebView.
#include <napi/native_api.h>
#include <stdlib.h>

extern char *lifelog_rule(const unsigned char *, size_t);
extern void lifelog_rule_free(char *);

static napi_value decide(napi_env env, napi_callback_info info) {
  size_t argc = 1, length, copied;
  napi_value input, result;
  if (napi_get_cb_info(env, info, &argc, &input, NULL, NULL) != napi_ok || argc != 1 ||
      napi_get_value_string_utf8(env, input, NULL, 0, &length) != napi_ok ||
      length > 1024 * 1024) goto failed;
  char *text = malloc(length + 1);
  if (!text) goto failed;
  if (napi_get_value_string_utf8(env, input, text, length + 1, &copied) != napi_ok ||
      copied != length) {
    free(text);
    goto failed;
  }
  char *reply = lifelog_rule((const unsigned char *)text, length);
  free(text);
  if (!reply) goto failed;
  napi_status status = napi_create_string_utf8(env, reply, NAPI_AUTO_LENGTH, &result);
  lifelog_rule_free(reply);
  if (status == napi_ok) return result;
failed:
  napi_throw_error(env, NULL, "storage.journal");
  return NULL;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor method = {
      "decide", NULL, decide, NULL, NULL, NULL, napi_default, NULL};
  return napi_define_properties(env, exports, 1, &method) == napi_ok ? exports : NULL;
}

static napi_module module = {
    .nm_version = 1, .nm_register_func = init, .nm_modname = "lifelog_core"};
__attribute__((constructor)) static void register_module(void) {
  napi_module_register(&module);
}
