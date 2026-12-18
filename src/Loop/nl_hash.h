/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef _NL_HASH_H
#define _NL_HASH_H

#include <stdint.h>


typedef struct _nl_htable_item nl_htable_item_t;

typedef void (*nl_hash_clean_callback)(nl_htable_item_t *);

typedef enum { NL_HASH_STR, NL_HASH_INT } nl_hash_type;

typedef struct _nl_htable {
    struct _nl_htable_item *first;
    struct _nl_htable_item **table;

    nl_hash_type type;
    nl_hash_clean_callback cleaner;

    unsigned size; /* A power of two */
    unsigned count;

} nl_htable_t;


struct _nl_htable_item {
    union {
        char *str;
        uint64_t integer;
    } key;

    union {
        void *addrs;
        uint32_t scalar;
    } content;

    struct _nl_htable_item *next;

    struct _nl_htable_item *lnext;
    struct _nl_htable_item *lprev;
};

#ifdef __cplusplus
extern "C" {
#endif

nl_htable_t *hashtbl_init_with_size(nl_hash_type type, int table_size);
nl_htable_t *hashtbl_init(nl_hash_type type);

void hashtbl_set_cleaner(nl_htable_t *htbl, nl_hash_clean_callback cleaner);
void hashtbl_free(nl_htable_t *htbl);
void *hashtbl_seek64(nl_htable_t *htbl, uint64_t key);
void hashtbl_erase64(nl_htable_t *htbl, uint64_t key);
void hashtbl_append64(nl_htable_t *htbl, uint64_t key, void *structaddr);

uint32_t nl_hash_str(const void *key, int len, int max_size);
unsigned int MurmurHash2(const void *key, int len, unsigned int seed);
void hashtbl_append(nl_htable_t *htbl, const char *key, int key_len,
                    void *structaddr);

void hashtbl_append_val32(nl_htable_t *htbl, const char *key, int key_len,
                          uint32_t val);

void hashtbl_erase(nl_htable_t *htbl, const char *key, int key_len);
void *hashtbl_seek(nl_htable_t *htbl, const char *key, int key_len);
uint32_t hashtbl_seek_val32(nl_htable_t *htbl, const char *key, int key_len);

#ifdef __cplusplus
}
#endif

#endif

