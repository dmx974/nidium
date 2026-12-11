#ifndef NIDIUM_TS_H
#define NIDIUM_TS_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct NidiumTsResult {
    char *code;
    size_t code_len;
    char *error;
    size_t error_len;
    int ok;
} NidiumTsResult;

NidiumTsResult nidium_ts_transpile(const char *source, size_t source_len, const char *filename);
void nidium_ts_free(NidiumTsResult result);

#ifdef __cplusplus
}
#endif

#endif
