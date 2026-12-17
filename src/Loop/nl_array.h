/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_ARRAY_H
#define __NL_ARRAY_H

#include "nl_pool.h"
#include "nl_buffer.h"


typedef nl_pool_list_t nl_array_t;

#define NL_ARRAY_USED_SLOT (1 << 1)
#define NL_ARRAY_VAL_BUF (1 << 2)
#define NL_ARRAY_VAL_INT (1 << 3)
#define NL_ARRAY_HASHED (1 << 4)

typedef enum { NL_ARRAY_HASH, NL_ARRAY_LIST } nl_array_index_e;

typedef struct _nl_array_item {
    /* inherit from nl_pool_t (same first sizeof(nl_pool_t) bytes
     * memory-print) */
    nl_pool_t pool;
    buffer *key;
    // buffer *val;
} nl_array_item_t;

#ifdef __cplusplus
extern "C" {
#endif

nl_array_t *nl_array_new(size_t n);
nl_array_item_t *nl_array_lookup_item(nl_array_t *array, const char *key,
                                        int klen);
buffer *nl_array_lookup(nl_array_t *array, const char *key, int klen);
buffer *nl_array_lookup_cstr(nl_array_t *array, const char *key, int klen);
void *nl_array_lookup_data(nl_array_t *array, const char *key, int klen);

nl_array_item_t *nl_array_add_b(nl_array_t *array, buffer *key,
                                  buffer *value);
nl_array_item_t *nl_array_add_n(nl_array_t *array, const char *key, int klen,
                                  const char *value, int vlen);
nl_array_item_t *nl_array_add_camelkey_n(nl_array_t *array, const char *key,
                                           int klen, const char *value,
                                           int vlen);
nl_array_item_t *nl_array_add(nl_array_t *array, const char *key,
                                const char *value);
void nl_array_destroy(nl_array_t *array);
nl_array_item_t *nl_array_add_ptr(nl_array_t *array, buffer *key, void *ptr);
nl_array_item_t *nl_array_add_ptrn(nl_array_t *array, const char *key,
                                     int klen, void *ptr);
void nl_array_delete(nl_array_t *array, const char *key, int klen);

#ifdef __cplusplus
}
#endif

#define NL_A_FOREACH(_array, _key, _val)                                      \
    nl_array_item_t *__array_item;                                            \
    for (__array_item = (nl_array_item_t *)_array->head;                      \
         __array_item != NULL;                                                 \
         __array_item = (nl_array_item_t *)__array_item->pool.next)           \
        if ((__array_item->pool.flags & NL_ARRAY_USED_SLOT)                   \
            && (_key = __array_item->key)                                      \
            && (_val = __array_item->pool.ptr.buf))

#endif

