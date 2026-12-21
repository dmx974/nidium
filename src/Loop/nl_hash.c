/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#ifndef _WIN32
#include <unistd.h>
#endif

#include "nl_hash.h"

/*
    Keys are compared as they are hashed : byte for byte. They were compared
    without case until December 2026, while the hash had it : "Load" and
    "load" were two entries, or one when they fell in the same bucket.
*/
#define nl_hash_same_key(a, b) (strcmp((a), (b)) == 0)

#include <sys/types.h>
#include <sys/stat.h>
#include <fcntl.h>

/*
    A table has a power of two buckets, 16 to start with, and doubles once it
    has more entries than buckets. It had 8209 from the start (64 kB), and no
    more however many entries it had.
*/
#define NL_HASH_INITIAL_SIZE 16
#define NL_HASH_MAX_SIZE (1u << 30)

extern unsigned long _nl_seed;


uint32_t nl_hash_str(const void *key, int len, int max)
{
    return MurmurHash2(key, len, _nl_seed) % max;
}

static unsigned nl_hash_bucket_str(const nl_htable_t *htbl, const char *key,
                                   int len)
{
    return MurmurHash2(key, len, _nl_seed) & (htbl->size - 1);
}

/*
    The final mix of MurmurHash3 : the low bits of a pointer are the same for
    all of them (alignment), and the bucket is the low bits of the hash.
*/
static unsigned nl_hash_bucket_int(const nl_htable_t *htbl, uint64_t key)
{
    key ^= key >> 33;
    key *= 0xff51afd7ed558ccdULL;
    key ^= key >> 33;
    key *= 0xc4ceb9fe1a85ec53ULL;
    key ^= key >> 33;

    return (unsigned)key & (htbl->size - 1);
}

/*
    The bucket of an entry, again (the table grows). A string key is hashed
    with strlen() of the copy kept : this assumes that the key_len given to
    hashtbl_append*() is strlen(key), as Core::Hash (the only caller) gives.
    A key with a NUL inside, or a key_len shorter than the string, would be
    put back in another bucket than the one it's looked for in.
*/
static unsigned nl_hash_bucket_of(const nl_htable_t *htbl,
                                  const nl_htable_item_t *item)
{
    return htbl->type == NL_HASH_STR
               ? nl_hash_bucket_str(htbl, item->key.str,
                                    (int)strlen(item->key.str))
               : nl_hash_bucket_int(htbl, item->key.integer);
}

/* An entry was added : twice as many buckets once there are more entries */
static void nl_hash_added(nl_htable_t *htbl)
{
    nl_htable_item_t **table, *item;
    unsigned size;

    if (++htbl->count <= htbl->size || htbl->size >= NL_HASH_MAX_SIZE) {
        return;
    }

    size  = htbl->size * 2;
    table = calloc(size, sizeof(*table));
    if (table == NULL) {
        return; /* Longer chains, nothing else */
    }

    free(htbl->table);
    htbl->table = table;
    htbl->size  = size;

    /* Every entry is in the list of all of them */
    for (item = htbl->first; item != NULL; item = item->lnext) {
        unsigned bucket = nl_hash_bucket_of(htbl, item);

        item->next    = table[bucket];
        table[bucket] = item;
    }
}

nl_htable_t *hashtbl_init_with_size(nl_hash_type type, int table_size)
{
    nl_htable_item_t **htbl_item;
    nl_htable_t *htbl;
    unsigned size = 1;

    /* What is asked is where it starts, rounded to a power of two */
    while (size < (unsigned)table_size && size < NL_HASH_MAX_SIZE) {
        size <<= 1;
    }

    htbl = malloc(sizeof(*htbl));

    htbl_item = (nl_htable_item_t **)calloc(size, sizeof(*htbl_item));

    htbl->size    = size;
    htbl->count   = 0;
    htbl->first   = NULL;
    htbl->table   = htbl_item;
    htbl->type    = type;
    htbl->cleaner = NULL;

    return htbl;
}

nl_htable_t *hashtbl_init(nl_hash_type type)
{
    return hashtbl_init_with_size(type, NL_HASH_INITIAL_SIZE);
}

void hashtbl_set_cleaner(nl_htable_t *htbl, nl_hash_clean_callback cleaner)
{
    htbl->cleaner = cleaner;
}

void hashtbl_free(nl_htable_t *htbl)
{
    size_t i;
    nl_htable_item_t *hTmp;
    nl_htable_item_t *hNext;

    for (i = 0; i < htbl->size; i++) {
        hTmp = htbl->table[i];
        while (hTmp != 0) {
            hNext = hTmp->next;

            if (htbl->cleaner) {
                htbl->cleaner(hTmp);
            }

            if (htbl->type == NL_HASH_STR) {
                free(hTmp->key.str);
                hTmp->key.str = NULL;
            }
            free(hTmp);
            hTmp = hNext;
        }
    }

    free(htbl->table);
    free(htbl);
}

void hashtbl_append64(nl_htable_t *htbl, uint64_t key, void *structaddr)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp, *hDbl;

    key_hash = nl_hash_bucket_int(htbl, key);

    hTmp = (nl_htable_item_t *)malloc(sizeof(*hTmp));

    hTmp->next  = NULL;
    hTmp->lnext = htbl->first;
    hTmp->lprev = NULL;

    hTmp->key.integer = key;

    hTmp->content.addrs = (void *)structaddr;

    if (htbl->table[key_hash] != NULL) {
        hDbl = htbl->table[key_hash];

        while (hDbl != NULL) {
            if (key == hDbl->key.integer) {
                /*
                    The value replaced goes, not the new one (until
                    2026-12-21 the new one was cleaned and kept, the old
                    one leaked)
                */
                if (htbl->cleaner && hDbl->content.addrs != structaddr) {
                    htbl->cleaner(hDbl);
                }
                free(hTmp);
                hDbl->content.addrs = (void *)structaddr;
                return;
            } else {
                hDbl = hDbl->next;
            }
        }
        hTmp->next = htbl->table[key_hash];
    }

    if (htbl->first != NULL) {
        htbl->first->lprev = hTmp;
    }

    htbl->first = hTmp;

    htbl->table[key_hash] = hTmp;

    nl_hash_added(htbl);
}


void hashtbl_erase64(nl_htable_t *htbl, uint64_t key)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp, *hPrev;

    key_hash = nl_hash_bucket_int(htbl, key);

    hTmp  = htbl->table[key_hash];
    hPrev = NULL;

    while (hTmp != NULL) {
        if (key == hTmp->key.integer) {

            if (htbl->cleaner) {
                htbl->cleaner(hTmp);
            }

            if (hPrev != NULL) {
                hPrev->next = hTmp->next;
            } else {
                htbl->table[key_hash] = hTmp->next;
            }

            if (hTmp->lprev == NULL) {
                htbl->first = hTmp->lnext;
            } else {
                hTmp->lprev->lnext = hTmp->lnext;
            }
            if (hTmp->lnext != NULL) {
                hTmp->lnext->lprev = hTmp->lprev;
            }

            hTmp->key.integer = 0;

            free(hTmp);
            htbl->count--;
            return;
        }
        hPrev = hTmp;
        hTmp  = hTmp->next;
    }
}

void *hashtbl_seek64(nl_htable_t *htbl, uint64_t key)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp;

    key_hash = nl_hash_bucket_int(htbl, key);

    hTmp = htbl->table[key_hash];

    while (hTmp != NULL) {
        if (key == hTmp->key.integer) {
            return (void *)(hTmp->content.addrs);
        }
        hTmp = hTmp->next;
    }

    return NULL;
}

void hashtbl_append_val32(nl_htable_t *htbl, const char *key, int key_len,
                          uint32_t val)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp, *hDbl;

    if (key == NULL) {
        return;
    }

    key_hash = nl_hash_bucket_str(htbl, key, key_len);

    hTmp = (nl_htable_item_t *)malloc(sizeof(*hTmp));

    hTmp->next  = NULL;
    hTmp->lnext = htbl->first;
    hTmp->lprev = NULL;

    hTmp->key.str = malloc(sizeof(char) * (key_len + 1));

    hTmp->content.scalar = val;

    memcpy(hTmp->key.str, key, key_len + 1);

    if (htbl->table[key_hash] != NULL) {
        hDbl = htbl->table[key_hash];

        while (hDbl != NULL) {
            if (nl_hash_same_key(hDbl->key.str, key)) {
                free(hTmp->key.str);
                free(hTmp);
                hDbl->content.scalar = val;
                return;
            } else {
                hDbl = hDbl->next;
            }
        }
        hTmp->next = htbl->table[key_hash];
    }

    if (htbl->first != NULL) {
        htbl->first->lprev = hTmp;
    }

    htbl->first = hTmp;

    htbl->table[key_hash] = hTmp;

    nl_hash_added(htbl);
}

void hashtbl_append(nl_htable_t *htbl, const char *key, int key_len,
                    void *structaddr)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp, *hDbl;

    if (key == NULL) {
        return;
    }

    key_hash = nl_hash_bucket_str(htbl, key, key_len);

    hTmp = (nl_htable_item_t *)malloc(sizeof(*hTmp));

    hTmp->next  = NULL;
    hTmp->lnext = htbl->first;
    hTmp->lprev = NULL;

    hTmp->key.str = malloc(sizeof(char) * (key_len + 1));

    hTmp->content.addrs = (void *)structaddr;

    memcpy(hTmp->key.str, key, key_len + 1);

    if (htbl->table[key_hash] != NULL) {
        hDbl = htbl->table[key_hash];

        while (hDbl != NULL) {
            if (nl_hash_same_key(hDbl->key.str, key)) {
                /* The value replaced goes, not the new one */
                if (htbl->cleaner && hDbl->content.addrs != structaddr) {
                    htbl->cleaner(hDbl);
                }
                free(hTmp->key.str);
                free(hTmp);
                hDbl->content.addrs = (void *)structaddr;
                return;
            } else {
                hDbl = hDbl->next;
            }
        }
        hTmp->next = htbl->table[key_hash];
    }

    if (htbl->first != NULL) {
        htbl->first->lprev = hTmp;
    }

    htbl->first = hTmp;

    htbl->table[key_hash] = hTmp;

    nl_hash_added(htbl);
}


void hashtbl_erase(nl_htable_t *htbl, const char *key, int key_len)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp, *hPrev;

    if (key == NULL) {
        return;
    }

    key_hash = nl_hash_bucket_str(htbl, key, key_len);

    hTmp  = htbl->table[key_hash];
    hPrev = NULL;

    while (hTmp != NULL) {
        if (nl_hash_same_key(hTmp->key.str, key)) {
            if (htbl->cleaner) {
                htbl->cleaner(hTmp);
            }
            if (hPrev != NULL) {
                hPrev->next = hTmp->next;
            } else {
                htbl->table[key_hash] = hTmp->next;
            }

            if (hTmp->lprev == NULL) {
                htbl->first = hTmp->lnext;
            } else {
                hTmp->lprev->lnext = hTmp->lnext;
            }
            if (hTmp->lnext != NULL) {
                hTmp->lnext->lprev = hTmp->lprev;
            }

            free(hTmp->key.str);
            free(hTmp);
            htbl->count--;
            return;
        }
        hPrev = hTmp;
        hTmp  = hTmp->next;
    }
}

void *hashtbl_seek(nl_htable_t *htbl, const char *key, int key_len)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp;

    if (key == NULL) {
        return NULL;
    }

    key_hash = nl_hash_bucket_str(htbl, key, key_len);

    hTmp = htbl->table[key_hash];

    while (hTmp != NULL) {
        if (nl_hash_same_key(hTmp->key.str, key)) {
            return (void *)(hTmp->content.addrs);
        }
        hTmp = hTmp->next;
    }

    return NULL;
}

uint32_t hashtbl_seek_val32(nl_htable_t *htbl, const char *key, int key_len)
{
    unsigned int key_hash;
    nl_htable_item_t *hTmp;

    if (key == NULL) {
        return 0;
    }

    key_hash = nl_hash_bucket_str(htbl, key, key_len);

    hTmp = htbl->table[key_hash];

    while (hTmp != NULL) {
        if (nl_hash_same_key(hTmp->key.str, key)) {
            return hTmp->content.scalar;
        }
        hTmp = hTmp->next;
    }

    return 0;
}

//-----------------------------------------------------------------------------
// MurmurHash2, by Austin Appleby

unsigned int MurmurHash2(const void *key, int len, unsigned int seed)
{
    // 'm' and 'r' are mixing constants generated offline.
    // They're not really 'magic', they just happen to work well.

    const unsigned int m = 0x5bd1e995;
    const int r          = 24;

    // Initialize the hash to a 'random' value

    unsigned int h = seed ^ len;

    // Mix 4 bytes at a time into the hash

    const unsigned char *data = (const unsigned char *)key;

    while (len >= 4) {
        unsigned int k;

        /* The key isn't always aligned */
        memcpy(&k, data, sizeof(k));

        k *= m;
        k ^= k >> r;
        k *= m;

        h *= m;
        h ^= k;

        data += 4;
        len -= 4;
    }

    // Handle the last few bytes of the input array

    switch (len) {
        case 3:
            h ^= data[2] << 16;
        case 2:
            h ^= data[1] << 8;
        case 1:
            h ^= data[0];
            h *= m;
            break;
        default:
            break;
    };

    // Do a few final mixes of the hash to ensure the last few
    // bytes are well-incorporated.

    h ^= h >> 13;
    h *= m;
    h ^= h >> 15;

    return h;
}

