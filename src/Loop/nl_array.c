/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "nl_array.h"
#include <string.h>

/* strcasecmp() is _stricmp() for Windows */
#ifdef _WIN32
#define strcasecmp _stricmp
#define strncasecmp _strnicmp
#else
#include <strings.h>
#endif


static void nl_array_clean_cb(nl_pool_t *item, void *ctx);

nl_array_t *nl_array_new(size_t n)
{
    nl_array_t *array;
    array = (nl_array_t *)nl_new_pool_list(sizeof(nl_array_item_t), n);

    return array;
}

nl_array_item_t *nl_array_lookup_item(nl_array_t *array, const char *key,
                                        int klen)
{
    buffer *k, *v;
    if (!array) {
        return NULL;
    }
    NL_A_FOREACH(array, k, v)
    {
        if (k->used == klen && memcmp(key, k->data, klen) == 0) {
            return __array_item;
        }
    }

    return NULL;
}

buffer *nl_array_lookup(nl_array_t *array, const char *key, int klen)
{
    buffer *k, *v;
    if (!array) {
        return NULL;
    }

    NL_A_FOREACH(array, k, v)
    {
        if (k->used == klen
            && strncasecmp(key, (const char *)k->data, klen) == 0) {
            return v;
        }
    }

    return NULL;
}

buffer *nl_array_lookup_cstr(nl_array_t *array, const char *key, int klen)
{
    buffer *k, *v;
    if (!array) {
        return NULL;
    }

    NL_A_FOREACH(array, k, v)
    {
        if (k->data[k->used - 1] == '\0' && k->used == klen + 1
            && strcasecmp(key, (const char *)k->data) == 0) {
            return v;
        }
    }

    return NULL;
}

void *nl_array_lookup_data(nl_array_t *array, const char *key, int klen)
{
    buffer *k, *v;
    if (!array) {
        return NULL;
    }
    NL_A_FOREACH(array, k, v)
    {
        if (k->used == klen
            && strncasecmp(key, (const char *)k->data, klen) == 0) {
            return __array_item->pool.ptr.data;
        }
    }

    return NULL;
}

void nl_array_delete(nl_array_t *array, const char *key, int klen)
{
    if (!array) {
        return;
    }
    nl_array_item_t *item = nl_array_lookup_item(array, key, klen);

    if (item != NULL) {
        item->pool.flags &= ~NL_ARRAY_USED_SLOT;
        buffer_destroy(item->key);

        switch (item->pool.flags & ~NL_POOL_ALL_FLAGS) {
            case NL_ARRAY_VAL_BUF:
                buffer_destroy(item->pool.ptr.buf);
                item->pool.flags &= ~NL_ARRAY_VAL_BUF;
                break;
            case NL_ARRAY_VAL_INT:
                break;
            default:
                break;
        }

        array->current = (nl_pool_t *)item;
    }
}

static nl_array_item_t *nl_array_add_s(nl_array_t *array, buffer *key)
{
    nl_array_item_t *slot;

    nl_array_delete(array, (const char *)key->data, key->used);

    slot = (nl_array_item_t *)array->current;

    if (slot == NULL || (slot->pool.flags & NL_ARRAY_USED_SLOT)) {
        slot = (nl_array_item_t *)nl_grow_pool(array, 4);
    }

    slot->pool.flags |= NL_ARRAY_USED_SLOT;

    slot->key = key;

    array->current = slot->pool.next;

    if (array->current == NULL
        || (((nl_array_item_t *)array->current)->pool.flags
            & NL_ARRAY_USED_SLOT)) {

        array->current = array->head;

        while (array->current != NULL
               && (((nl_array_item_t *)array->current)->pool.flags
                   & NL_ARRAY_USED_SLOT)) {
            array->current = ((nl_array_item_t *)array->current)->pool.next;
        }
    }

    return slot;
}

nl_array_item_t *nl_array_add_b(nl_array_t *array, buffer *key,
                                  buffer *value)
{
    nl_array_item_t *slot = nl_array_add_s(array, key);

    slot->pool.flags |= NL_ARRAY_VAL_BUF;
    slot->pool.ptr.buf = value;

    return slot;
}

nl_array_item_t *nl_array_add_ptr(nl_array_t *array, buffer *key, void *ptr)
{
    nl_array_item_t *slot = nl_array_add_s(array, key);

    slot->pool.ptr.data = ptr;

    return slot;
}

nl_array_item_t *nl_array_add_ptrn(nl_array_t *array, const char *key,
                                     int klen, void *ptr)
{
    buffer *k;
    k = buffer_new(klen + 1);

    buffer_append_string_n(k, key, klen);

    return nl_array_add_ptr(array, k, ptr);
}

nl_array_item_t *nl_array_add_n(nl_array_t *array, const char *key, int klen,
                                  const char *value, int vlen)
{
    buffer *k, *v;

    k = buffer_new(klen + 1);
    v = buffer_new(vlen + 1);

    buffer_append_string_n(k, key, klen);
    buffer_append_string_n(v, value, vlen);

    return nl_array_add_b(array, k, v);
}

nl_array_item_t *nl_array_add_camelkey_n(nl_array_t *array, const char *key,
                                           int klen, const char *value,
                                           int vlen)
{
    buffer *k, *v;

    k = buffer_new(klen + 1);
    v = buffer_new(vlen + 1);

    buffer_append_string_n(k, key, klen);
    buffer_append_string_n(v, value, vlen);

    buffer_camelify(k);

    return nl_array_add_b(array, k, v);
}


nl_array_item_t *nl_array_add(nl_array_t *array, const char *key,
                                const char *value)
{
    return nl_array_add_n(array, key, strlen(key), value, strlen(value));
}

void nl_array_destroy(nl_array_t *array)
{
    if (!array) {
        return;
    }
    nl_destroy_pool_list_ordered((nl_pool_list_t *)array, nl_array_clean_cb,
                                  NULL);
}

static void nl_array_clean_cb(nl_pool_t *item, void *ctx)
{
    nl_array_item_t *array = (nl_array_item_t *)item;

    if (!(array->pool.flags & NL_ARRAY_USED_SLOT)) {
        return;
    }
    array->pool.flags &= ~NL_ARRAY_USED_SLOT;

    buffer_destroy(array->key);

    switch (array->pool.flags & ~NL_POOL_ALL_FLAGS) {
        case NL_ARRAY_VAL_BUF:
            buffer_destroy(array->pool.ptr.buf);
            break;
        case NL_ARRAY_VAL_INT:
        default:
            break;
    }
}

