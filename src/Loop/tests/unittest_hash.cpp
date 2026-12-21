/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_hash.h>

#define KEY1 "1234567890123456"
#define KEY2 "2345678901234567"

/* Declared by the loop (C) */
extern "C" {
unsigned long _nl_seed = 31415961;
}

TEST(Hash, MurmurHash)
{
    unsigned int hash;

    hash = MurmurHash2(KEY1, strlen(KEY1), _nl_seed);
    EXPECT_EQ(hash, 2247823904);
    hash = MurmurHash2(KEY2, strlen(KEY2), _nl_seed);
    EXPECT_EQ(hash, 282487095);
}

TEST(Hash, Hashstr)
{
    uint32_t hash;

    hash = nl_hash_str(KEY1, strlen(KEY1), 12);
    EXPECT_EQ(hash, 8);
    hash = nl_hash_str(KEY2, strlen(KEY2), 12);
    EXPECT_EQ(hash, 3);
}

TEST(Hash, HashTableSimple)
{
    uint32_t value;
    nl_htable_t *table = NULL;

    table = hashtbl_init(NL_HASH_INT);
    EXPECT_TRUE(table != NULL);

    hashtbl_append_val32(table, KEY1, strlen(KEY1), 123456);
    value = hashtbl_seek_val32(table, KEY1, strlen(KEY1));
    EXPECT_EQ(value, 123456);

    hashtbl_append_val32(table, KEY2, strlen(KEY2), 234567);
    value = hashtbl_seek_val32(table, KEY2, strlen(KEY2));
    EXPECT_EQ(value, 234567);

    hashtbl_erase(table, KEY2, strlen(KEY2));
    value = hashtbl_seek_val32(table, KEY2, strlen(KEY2));
    EXPECT_EQ(value, 0);

    hashtbl_erase(table, KEY1, strlen(KEY1));
    value = hashtbl_seek_val32(table, KEY1, strlen(KEY1));
    EXPECT_EQ(value, 0);

    hashtbl_free(table);
}

/*
    Keys that only differ by their case are two keys, wherever they fall : with
    one bucket they are in the same one, where they were once compared without
    case and took the place of each other.
*/
TEST(Hash, HashTableKeyCase)
{
    for (int size : { 1, 32, 8209 }) {
        nl_htable_t *table = hashtbl_init_with_size(NL_HASH_STR, size);
        int lower = 1, upper = 2, mixed = 3;

        hashtbl_append(table, "load", 4, &lower);
        hashtbl_append(table, "LOAD", 4, &upper);
        hashtbl_append(table, "Load", 4, &mixed);

        EXPECT_EQ(hashtbl_seek(table, "load", 4), &lower) << size;
        EXPECT_EQ(hashtbl_seek(table, "LOAD", 4), &upper) << size;
        EXPECT_EQ(hashtbl_seek(table, "Load", 4), &mixed) << size;
        EXPECT_TRUE(hashtbl_seek(table, "loaD", 4) == NULL) << size;

        hashtbl_erase(table, "LOAD", 4);

        EXPECT_EQ(hashtbl_seek(table, "load", 4), &lower) << size;
        EXPECT_TRUE(hashtbl_seek(table, "LOAD", 4) == NULL) << size;
        EXPECT_EQ(hashtbl_seek(table, "Load", 4), &mixed) << size;

        /* The same key again replaces its value */
        hashtbl_append(table, "load", 4, &upper);
        EXPECT_EQ(hashtbl_seek(table, "load", 4), &upper) << size;

        hashtbl_free(table);
    }

    nl_htable_t *numbers = hashtbl_init_with_size(NL_HASH_STR, 1);

    hashtbl_append_val32(numbers, "key", 3, 1);
    hashtbl_append_val32(numbers, "KEY", 3, 2);

    EXPECT_EQ(hashtbl_seek_val32(numbers, "key", 3), 1u);
    EXPECT_EQ(hashtbl_seek_val32(numbers, "KEY", 3), 2u);
    EXPECT_EQ(hashtbl_seek_val32(numbers, "Key", 3), 0u);

    hashtbl_free(numbers);
}

struct dummy_t {
    int a;
};

struct dummy_t *Dummy_New(int a)
{
    struct dummy_t *dummy;
    dummy    = (struct dummy_t *)malloc(sizeof(*dummy));
    dummy->a = a;
    return dummy;
}

void Dummy_Delete(nl_htable_item_t *item)
{
    struct dummy_t *dummy;

    dummy = (struct dummy_t *)item->content.addrs;

    free(dummy);
}

TEST(Hash, HashTableKey64)
{
    struct dummy_t *value;
    nl_htable_t *table = NULL;

    table = hashtbl_init(NL_HASH_STR);
    EXPECT_TRUE(table != NULL);

    hashtbl_set_cleaner(table, Dummy_Delete);

    value = Dummy_New(123456);
    hashtbl_append64(table, 123, value);
    value = (struct dummy_t *)hashtbl_seek64(table, 123);
    EXPECT_EQ(value->a, 123456);

    value = Dummy_New(234567);
    hashtbl_append64(table, 122, value);
    value = (struct dummy_t *)hashtbl_seek64(table, 122);
    EXPECT_EQ(value->a, 234567);


    hashtbl_erase64(table, 123);
    value = (struct dummy_t *)hashtbl_seek64(table, 123);
    EXPECT_TRUE(value == NULL);

    hashtbl_erase64(table, 122);
    value = (struct dummy_t *)hashtbl_seek64(table, 122);
    EXPECT_TRUE(value == NULL);

    hashtbl_free(table);
}


TEST(Hash, HashTableStr)
{
    struct dummy_t *value;
    nl_htable_t *table = NULL;

    table = hashtbl_init_with_size(NL_HASH_STR, 1);
    EXPECT_TRUE(table != NULL);

    hashtbl_set_cleaner(table, Dummy_Delete);

    value = Dummy_New(123456);
    hashtbl_append(table, KEY1, strlen(KEY1), value);
    value = (struct dummy_t *)hashtbl_seek(table, KEY1, strlen(KEY1));
    EXPECT_EQ(value->a, 123456);

    value = Dummy_New(234567);
    hashtbl_append(table, KEY2, strlen(KEY2), value);
    value = (struct dummy_t *)hashtbl_seek(table, KEY2, strlen(KEY2));
    EXPECT_EQ(value->a, 234567);


    hashtbl_erase(table, KEY1, strlen(KEY1));
    value = (struct dummy_t *)hashtbl_seek(table, KEY1, strlen(KEY1));
    EXPECT_TRUE(value == NULL);

    hashtbl_erase(table, KEY2, strlen(KEY2));
    value = (struct dummy_t *)hashtbl_seek(table, KEY2, strlen(KEY2));
    EXPECT_TRUE(value == NULL);

    hashtbl_free(table);
}

#undef KEY1
#undef KEY2

/* A table starts small and grows with what it has : nothing is lost */
TEST(Hash, HashTableGrows)
{
    nl_htable_t *strings = hashtbl_init(NL_HASH_STR);
    nl_htable_t *numbers = hashtbl_init_with_size(NL_HASH_INT, 1);
    const int count      = 20000;
    char key[32];

    EXPECT_EQ(strings->size, 16u);
    EXPECT_EQ(numbers->size, 1u);

    for (int i = 0; i < count; i++) {
        int len = snprintf(key, sizeof(key), "key-%d", i);

        hashtbl_append(strings, key, len, (void *)(uintptr_t)(i + 1));
        /* Pointers : the same low bits for all */
        hashtbl_append64(numbers, 0x7f0000000000ULL + (uint64_t)i * 64,
                         (void *)(uintptr_t)(i + 1));
    }

    EXPECT_EQ(strings->count, (unsigned)count);
    EXPECT_GE(strings->size, (unsigned)count);
    EXPECT_EQ(strings->size & (strings->size - 1), 0u);
    EXPECT_GE(numbers->size, (unsigned)count);

    /* Every other one goes */
    for (int i = 0; i < count; i += 2) {
        int len = snprintf(key, sizeof(key), "key-%d", i);

        hashtbl_erase(strings, key, len);
        hashtbl_erase64(numbers, 0x7f0000000000ULL + (uint64_t)i * 64);
    }

    EXPECT_EQ(strings->count, (unsigned)count / 2);
    EXPECT_EQ(numbers->count, (unsigned)count / 2);

    int found = 0, listed = 0;

    for (int i = 0; i < count; i++) {
        int len       = snprintf(key, sizeof(key), "key-%d", i);
        void *wanted = i % 2 ? (void *)(uintptr_t)(i + 1) : NULL;

        found += hashtbl_seek(strings, key, len) == wanted;
        found += hashtbl_seek64(numbers, 0x7f0000000000ULL + (uint64_t)i * 64)
                 == wanted;
    }

    for (nl_htable_item_t *item = strings->first; item; item = item->lnext) {
        listed++;
    }

    EXPECT_EQ(found, count * 2);
    EXPECT_EQ(listed, count / 2);

    hashtbl_free(strings);
    hashtbl_free(numbers);
}

static int g_hash_cleaned         = 0;
static void *g_hash_last_cleaned  = NULL;

static void Counting_Delete(nl_htable_item_t *item)
{
    g_hash_cleaned++;
    g_hash_last_cleaned = item->content.addrs;
}

/*
    A key given again replaces its value : with a cleaner, the value replaced
    is the one cleaned, not the new one (until 2026-12-21 the new value was
    cleaned and kept in the table, and the old one leaked)
*/
TEST(Hash, ReplacedValueIsCleaned)
{
    int first = 1, second = 2;

    for (int type = 0; type < 2; type++) {
        nl_htable_t *table = hashtbl_init(type ? NL_HASH_STR : NL_HASH_INT);

        hashtbl_set_cleaner(table, Counting_Delete);
        g_hash_cleaned      = 0;
        g_hash_last_cleaned = NULL;

        if (type) {
            hashtbl_append(table, "replaced", 8, &first);
            hashtbl_append(table, "replaced", 8, &second);
            EXPECT_EQ(hashtbl_seek(table, "replaced", 8), &second);
        } else {
            hashtbl_append64(table, 42, &first);
            hashtbl_append64(table, 42, &second);
            EXPECT_EQ(hashtbl_seek64(table, 42), &second);
        }

        EXPECT_EQ(g_hash_cleaned, 1);
        EXPECT_EQ(g_hash_last_cleaned, &first);

        /* The same value again : nothing to clean */
        if (type) {
            hashtbl_append(table, "replaced", 8, &second);
        } else {
            hashtbl_append64(table, 42, &second);
        }
        EXPECT_EQ(g_hash_cleaned, 1);

        hashtbl_free(table);
        EXPECT_EQ(g_hash_cleaned, 2);
        EXPECT_EQ(g_hash_last_cleaned, &second);
    }
}
