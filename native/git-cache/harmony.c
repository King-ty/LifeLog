// ArkWeb stays responsive during network I/O. The root and trust directory
// are supplied by the host, never by the web view.
#include <napi/native_api.h>
#include <stdlib.h>

extern char *lifelog_git_apply(const char *, const char *, const char *);
extern void lifelog_git_free(char *);

typedef struct {
  napi_async_work work;
  napi_deferred deferred;
  char *args[3];
  char *reply;
} Job;

static void release(napi_env env, Job *job) {
  if (job->work) napi_delete_async_work(env, job->work);
  for (int i = 0; i < 3; i++) free(job->args[i]);
  lifelog_git_free(job->reply);
  free(job);
}

static void run(napi_env env, void *opaque) {
  Job *job = opaque;
  job->reply = lifelog_git_apply(job->args[0], job->args[1], job->args[2]);
}

static void reject(napi_env env, Job *job) {
  napi_value reason;
  if (napi_get_null(env, &reason) == napi_ok)
    napi_reject_deferred(env, job->deferred, reason);
}

static void complete(napi_env env, napi_status status, void *opaque) {
  Job *job = opaque;
  napi_value result;
  if (status == napi_ok && job->reply &&
      napi_create_string_utf8(env, job->reply, NAPI_AUTO_LENGTH, &result) == napi_ok)
    napi_resolve_deferred(env, job->deferred, result);
  else
    reject(env, job);
  release(env, job);
}

static napi_value execute(napi_env env, napi_callback_info info) {
  napi_value args[3], name, promise;
  size_t argc = 3;
  if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 3 ||
      napi_create_string_utf8(env, "LifeLogGit", NAPI_AUTO_LENGTH, &name) != napi_ok)
    return NULL;
  Job *job = calloc(1, sizeof(Job));
  if (!job) return NULL;
  if (napi_create_promise(env, &job->deferred, &promise) != napi_ok) {
    free(job);
    return NULL;
  }
  for (int i = 0; i < 3; i++) {
    size_t length, copied;
    if (napi_get_value_string_utf8(env, args[i], NULL, 0, &length) != napi_ok ||
        length > 128 * 1024 * 1024) goto failed;
    job->args[i] = malloc(length + 1);
    if (!job->args[i] ||
        napi_get_value_string_utf8(env, args[i], job->args[i], length + 1, &copied) != napi_ok ||
        copied != length) goto failed;
  }
  if (napi_create_async_work(env, NULL, name, run, complete, job, &job->work) != napi_ok ||
      napi_queue_async_work(env, job->work) != napi_ok) goto failed;
  return promise;

failed:
  reject(env, job);
  release(env, job);
  return promise;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor method = {
      "execute", NULL, execute, NULL, NULL, NULL, napi_default, NULL};
  return napi_define_properties(env, exports, 1, &method) == napi_ok ? exports : NULL;
}

static napi_module module = {
    .nm_version = 1, .nm_register_func = init, .nm_modname = "lifelog_git"};
__attribute__((constructor)) static void register_module(void) {
  napi_module_register(&module);
}
