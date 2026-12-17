/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_POOL_H
#define __NL_POOL_H

#include "nl_buffer.h"

#define NL_POOL_ALLOC 0x01
#define NL_POOL_ALL_FLAGS NL_POOL_ALLOC

typedef struct _nl_pool {
    union {
        void *data;
        int fd;
        buffer *buf;
    } ptr; /* public */
    struct _nl_pool *next;
    struct _nl_pool *prev;
    uint32_t flags;
} nl_pool_t;

typedef struct _nl_pool_list {
    nl_pool_t *head;
    nl_pool_t *queue;
    nl_pool_t *current;

    size_t size;
} nl_pool_list_t;

typedef void (*nl_pool_clean_callback)(nl_pool_t *, void *ctx);

#ifdef __cplusplus
extern "C" {
#endif

nl_pool_t *nl_new_pool(size_t size, size_t n);
nl_pool_list_t *nl_new_pool_list(size_t size, size_t n);
nl_pool_t *nl_grow_pool(nl_pool_list_t *list, size_t n);
nl_pool_t *nl_pool_head_to_queue(nl_pool_list_t *list);
nl_pool_t *nl_pool_head_to_current(nl_pool_list_t *list);
void nl_pool_push(nl_pool_list_t *list, void *data);
void nl_pool_rewind(nl_pool_list_t *list);

void nl_init_pool_list(nl_pool_list_t *list, size_t size, size_t n);
void nl_destroy_pool(nl_pool_t *pool);
void nl_destroy_pool_with_cleaner(nl_pool_t *pool,
                                   nl_pool_clean_callback cleaner, void *ctx);
void nl_destroy_pool_ordered(nl_pool_t *pool, nl_pool_clean_callback cleaner,
                              void *ctx);
void nl_destroy_pool_list(nl_pool_list_t *list);
void nl_destroy_pool_list_ordered(nl_pool_list_t *list,
                                   nl_pool_clean_callback cleaner, void *ctx);
void nl_destroy_pool_list_with_cleaner(nl_pool_list_t *list,
                                        nl_pool_clean_callback cleaner,
                                        void *ctx);
#ifdef __cplusplus
}
#endif

#define NL_P_FOREACH(_list, _val)                                             \
    nl_pool_t *__pool_item = NULL;                                            \
    for (__pool_item = _list->head;                                            \
         __pool_item != NULL && (_val = __pool_item->ptr.data) != NULL;        \
         __pool_item = __pool_item->next)

#define NL_P_FOREACH_REVERSE(_list, _val)                                     \
    nl_pool_t *__pool_item = NULL;                                            \
    _val = NULL;                                                               \
    if (_list->current)                                                        \
        for (__pool_item = _list->current->prev;                               \
             __pool_item != NULL && (_val = __pool_item->ptr.data) != NULL;    \
             __pool_item = __pool_item->prev)

#endif

