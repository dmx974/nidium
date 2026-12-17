/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_array.h>

#define ARRAY_TEST_TEXT_1 "Nidium"
#define ARRAY_TEST_TEXT_2 "A new breed of browser"

#define ARRAY_TEST_KEY_1 "K1"
#define ARRAY_TEST_KEY_2 "K2"

TEST(Array, Simple)
{
    nl_array_t *array;
    size_t size;

    array = NULL;


    size  = 1;
    array = nl_array_new(size);
    EXPECT_TRUE(array != NULL);
    // EXPECT_EQ(array->pool.size, size);
    nl_array_destroy(array);
}

TEST(Array, SimpleAdd)
{
    nl_array_t *array;
    nl_array_item_t *item;
    buffer *value;

    value = NULL;
    array = NULL;
    item  = NULL;
    array = nl_array_new(1);
    EXPECT_TRUE(array != NULL);

    // should not find anything in a empty array
    value = nl_array_lookup(array, ARRAY_TEST_KEY_1, strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(value == NULL);

    // should add someting
    item = nl_array_add(array, ARRAY_TEST_KEY_1, ARRAY_TEST_TEXT_1);
    EXPECT_TRUE(strcmp((char *)item->key->data, ARRAY_TEST_KEY_1) == 0);
    EXPECT_TRUE(strcmp((char *)item->pool.ptr.buf->data, ARRAY_TEST_TEXT_1)
                == 0);

    // should add another thing
    item  = nl_array_add(array, ARRAY_TEST_KEY_2, ARRAY_TEST_TEXT_2);
    value = nl_array_lookup(array, ARRAY_TEST_KEY_1, strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(strcmp((char *)value->data, ARRAY_TEST_TEXT_1) == 0);

    // should find somenthing
    value = nl_array_lookup(array, (char *)item->key->data, item->key->used);
    EXPECT_TRUE(strcmp((char *)value->data, ARRAY_TEST_TEXT_2) == 0);

    // should delete something and not find it anymore
    nl_array_delete(array, ARRAY_TEST_KEY_1, strlen(ARRAY_TEST_KEY_1));
    value = nl_array_lookup(array, ARRAY_TEST_KEY_1, strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(value == NULL);

    // should add someting again (with_n)
    item = nl_array_add_n(array, ARRAY_TEST_KEY_1, strlen(ARRAY_TEST_KEY_1),
                           ARRAY_TEST_TEXT_1, strlen(ARRAY_TEST_TEXT_1));
    EXPECT_TRUE(strcmp((char *)item->key->data, ARRAY_TEST_KEY_1) == 0);
    value = nl_array_lookup(array, ARRAY_TEST_KEY_1, strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(strcmp((char *)value->data, ARRAY_TEST_TEXT_1) == 0);


    nl_array_destroy(array);
}

TEST(Array, cstr)
{
    nl_array_t *array;
    buffer *value;
    nl_array_item_t *item;

    array = nl_array_new(10);

    value = NULL;
    // find it if it is not thery yet?
    value = nl_array_lookup_cstr(array, ARRAY_TEST_KEY_1,
                                  strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(value == NULL);

    // add it and find it
    item = nl_array_add_camelkey_n(array, ARRAY_TEST_KEY_1,
                                    strlen(ARRAY_TEST_KEY_1), ARRAY_TEST_TEXT_1,
                                    strlen(ARRAY_TEST_TEXT_1));
    //@FIXME: this should not be needed!
    buffer_append_char(item->key, '\0');
    value = nl_array_lookup_cstr(array, (char *)item->key->data,
                                  strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(strcmp((char *)value->data, ARRAY_TEST_TEXT_1) == 0);


    nl_array_destroy(array);
}

TEST(Array, AddPtr)
{
    nl_array_t *array;
    buffer *buffer; //#, *b;
    nl_array_item_t *item;
    void *value;

    array  = nl_array_new(10);
    buffer = buffer_new(strlen(ARRAY_TEST_KEY_1));
    buffer_append_string(buffer, ARRAY_TEST_KEY_1);

    // should store a pointer
    nl_array_add_ptr(array, buffer, (void *)&ARRAY_TEST_TEXT_1);
    value = nl_array_lookup_data(array, ARRAY_TEST_KEY_1,
                                  strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(strcmp((char *)value, ARRAY_TEST_TEXT_1) == 0);

    // should find the pointer
    item = nl_array_lookup_item(array, ARRAY_TEST_KEY_1,
                                 strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(strcmp((char *)item->key->data, ARRAY_TEST_KEY_1) == 0);

    nl_array_destroy(array);
}

TEST(Array, AddB)
{
    nl_array_t *array;
    buffer *buffer, *b;
    nl_array_item_t *item;

    array  = nl_array_new(10);
    buffer = buffer_new(strlen(ARRAY_TEST_KEY_1));
    buffer_append_string(buffer, ARRAY_TEST_KEY_1);
    b = buffer_new(strlen(ARRAY_TEST_TEXT_1));
    buffer_append_string(b, ARRAY_TEST_TEXT_1);

    // should store a buffer
    item = nl_array_add_b(array, buffer, b);
    EXPECT_TRUE(item != NULL);

    // should find the pointer
    item = nl_array_lookup_item(array, ARRAY_TEST_KEY_1,
                                 strlen(ARRAY_TEST_KEY_1));
    EXPECT_TRUE(strcmp((char *)item->key->data, ARRAY_TEST_KEY_1) == 0);

    nl_array_destroy(array);
}


/*TODO
NL_A_FOREACH
*/

#undef ARRAY_TEST_TEXT_1
#undef ARRAY_TEST_TEXT_2
#undef ARRAY_TEST_KEY_1
#undef ARRAY_TEST_KEY_2

