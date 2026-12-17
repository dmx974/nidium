/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <string.h>

#include "unittest.h"

#include <nl_pool.h>

TEST(Pool, Simple)
{
    nl_pool_t *pool;

    pool = NULL;

    pool = nl_new_pool(0, 2);
    EXPECT_TRUE(pool != NULL);
    EXPECT_TRUE(pool->next != NULL);
    EXPECT_TRUE(pool->next->next == NULL);
    EXPECT_TRUE(pool->prev == NULL);
    EXPECT_TRUE(pool == pool->next->prev);

    nl_destroy_pool(pool);
}

struct dummy_t {
    nl_pool_t pool;
    int a;
    char *b;
};
static struct dummy_t *Dummy_New(int a, const char *b)
{
    struct dummy_t *dummy;

    dummy    = (struct dummy_t *)malloc(sizeof(*dummy));
    dummy->a = a;
    dummy->b = strdup(b);

    return dummy;
}
static void Dummy_Delete(struct dummy_t *dummy)
{
    dummy->a = 0;
    free(dummy->b);
    dummy->b = NULL;
    free(dummy);
    dummy = NULL;
}

static void Dummy_Init(struct dummy_t *dummy)
{
    if (dummy) {
        dummy->a = 0;
        dummy->b = NULL;
    }
}

static void Dummy_Set(struct dummy_t *dummy, int a, const char *b)
{
    if (dummy) {
        dummy->a = a;
        if (dummy->b) {
            free(dummy->b);
            dummy->b = NULL;
        }
        dummy->b = strdup(b);
    }
}

static void Dummy_Clear(struct dummy_t *dummy)
{
    if (dummy) {
        dummy->a = 0;
        free(dummy->b);
        dummy->b = NULL;
    }
}

static void Dummy_Cleaner(nl_pool_t *pool, void *ctx)
{
    struct dummy_t *dummy;

    ctx = NULL;

    dummy = (struct dummy_t *)pool;
    Dummy_Clear(dummy);
}

TEST(Pool, allocate)
{
    nl_pool_t *pool;

    pool = nl_new_pool(sizeof(struct dummy_t), 2);
    Dummy_Init((struct dummy_t *)&pool->ptr.data);
    Dummy_Init((struct dummy_t *)&pool->next->ptr.data);
    Dummy_Set((struct dummy_t *)&pool->ptr.data, 1, "Nidium");
    Dummy_Set((struct dummy_t *)&pool->next->ptr.data, 2,
              "A new breed of browser");
    Dummy_Clear((struct dummy_t *)&pool->ptr.data);
    Dummy_Clear((struct dummy_t *)&pool->next->ptr.data);

    nl_destroy_pool(pool);
}

TEST(Pool, allocateAndClean)
{
    nl_pool_t *pool;

    pool = nl_new_pool(sizeof(struct dummy_t), 2);
    Dummy_Init((struct dummy_t *)&pool->ptr.data);
    Dummy_Init((struct dummy_t *)&pool->next->ptr.data);
    Dummy_Set((struct dummy_t *)&pool->ptr.data, 1, "Nidium");
    Dummy_Set((struct dummy_t *)&pool->next->ptr.data, 2,
              "A new breed of browser");

    nl_destroy_pool_ordered(pool, Dummy_Cleaner, NULL);
}

TEST(Pool, stacked)
{
    nl_pool_list_t list;

    nl_init_pool_list(&list, 0, 10);
    EXPECT_EQ(list.size, sizeof(nl_pool_t));
    EXPECT_TRUE(list.head != NULL);
    EXPECT_TRUE(list.head == list.current);
    EXPECT_TRUE(list.head->prev == NULL);
    EXPECT_TRUE(list.queue->next == NULL);

    nl_destroy_pool(list.head);
}

TEST(Pool, grow)
{
    nl_pool_list_t *list;
    nl_pool_t *pool, *orgQueue;
    int n;

    n        = 2;
    list     = nl_new_pool_list(0, n);
    orgQueue = list->queue;
    pool = nl_grow_pool(list, 6);
    EXPECT_TRUE(pool != NULL);
    EXPECT_TRUE(list->queue != orgQueue);

    nl_destroy_pool_list(list);
}

TEST(Pool, push)
{
    nl_pool_list_t *list;
    nl_pool_t *pool, *orgQueue, *orgHead, *orgCurrent, *newHead, *newCurrent;
    int n, *pn;

    n = 2;

    list     = nl_new_pool_list(0, 1);
    pool     = list->current;
    orgQueue = list->queue;
    nl_pool_push(list, (void *)&n);
    pn = (int *)list->head->ptr.data;
    EXPECT_EQ(*pn, n);
    EXPECT_TRUE(pool != list->current);
    EXPECT_TRUE(list->head->next->ptr.data == NULL);

    // if it is full, it should auto increment
    nl_pool_push(list, (void *)&n);
    EXPECT_TRUE(list->queue != orgQueue);
    pn = (int *)list->head->next->ptr.data;
    EXPECT_EQ(*pn, n);

    // it is a pointer, right?
    n++;
    EXPECT_TRUE(*pn == 3);

    // go to the end
    orgHead    = list->head;
    orgQueue   = list->queue;
    orgCurrent = list->current;
    newHead = nl_pool_head_to_queue(list);
    EXPECT_TRUE(list->head == newHead);
    EXPECT_TRUE(list->queue == orgHead);
    EXPECT_TRUE(list->queue->next == NULL);
    EXPECT_TRUE(list->current == orgCurrent);

    // rewind
    orgHead    = list->head;
    orgQueue   = list->queue;
    orgCurrent = list->current;
    nl_pool_rewind(list);
    EXPECT_TRUE(list->current = orgHead);
    EXPECT_TRUE(list->head = orgHead);
    EXPECT_TRUE(list->queue = orgQueue);

    // head_to_current
    orgHead    = list->head;
    orgQueue   = list->queue;
    orgCurrent = list->current;
    newCurrent = nl_pool_head_to_current(list);
    EXPECT_TRUE(list->current == newCurrent);
    EXPECT_TRUE(list->current == orgHead);
    EXPECT_TRUE(list->head == newCurrent);

    nl_destroy_pool_list(list);
}

/*
//@TODO:  foreach
//@TODO:  nl_destroy_pool_with_cleaner
//@TODO:  foreach_reverse (Especially in combination with head_to_current,
head_to_queue
*/

TEST(Pool, SimplePoolList)
{
    nl_pool_list_t *list;
    int n;

    for (n = 1; n < 33; n++) {
        list = NULL;
        list = nl_new_pool_list(0, n);
        EXPECT_TRUE(list != NULL);

        EXPECT_TRUE(list != NULL);
        EXPECT_TRUE(list->head != NULL);
        EXPECT_TRUE(list->head == list->current);
        EXPECT_TRUE(list->head->prev == NULL);
        EXPECT_TRUE(list->queue->next == NULL);

        nl_destroy_pool_list(list);
    }
}

