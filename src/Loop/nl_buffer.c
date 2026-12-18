/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "nl_buffer.h"

#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <ctype.h>
#include "nl_common.h"

void buffer_init(buffer *b)
{
    memset(b, 0, sizeof(buffer));
}


buffer *buffer_new(size_t size)
{
    buffer *b;

    b = malloc(sizeof(*b));
    buffer_init(b);

    /* TODO: removing a malloc by making b->data[] the last struct elem */

    if ((b->size = size) > 0) {
        b->data = malloc(size * sizeof(char));
    } else {
        b->size = 0;
    }
    return b;
}

void buffer_delete(buffer *b)
{
    if (b->data != NULL) {
        free(b->data);
        b->data = NULL;
        b->used = 0;
        b->size = 0;
    }
}

void buffer_destroy(buffer *b)
{
    if (b != NULL) {
        buffer_delete(b);
        free(b);
    }
}

void buffer_prepare(buffer *b, size_t size)
{
    if (b->size == 0) {
        b->size = size;
        b->used = 0;
        b->data = malloc(sizeof(char) * b->size);
    } else if (b->used + size > b->size) {
        /*
            Grow by half at least : appending in a loop then copies the
            data a constant number of times, not once per call.
        */
        size_t needed = b->used + nl_max(size, 1);
        size_t grown  = b->size + b->size / 2;

        b->size = nl_max(needed, grown);
        b->data = realloc(b->data, sizeof(char) * b->size);
    }
}

static void buffer_prepare_for(buffer *b, size_t size, size_t forsize)
{
    if (b->size == 0) {
        b->size = size;
        b->used = 0;
        b->data = malloc(sizeof(char) * b->size);
    } else if (b->used + forsize > b->size) {
        size_t needed = b->used + nl_max(nl_max(size, forsize), 1);
        size_t grown  = b->size + b->size / 2;

        b->size = nl_max(needed, grown);
        b->data = realloc(b->data, sizeof(char) * b->size);
    }
}

void buffer_append_data(buffer *b, const unsigned char *data, size_t size)
{
    if (!size) {
        return;
    }
    buffer_prepare(b, size + 1);
    memcpy(b->data + b->used, data, size);
    b->data[b->used + size] = '\0';
    b->used += size;
}

void buffer_append_char(buffer *b, const unsigned char data)
{
    buffer_prepare_for(b, 1024, 1);
    b->data[b->used] = data;
    b->used++;
}

void buffer_append_string(buffer *b, const char *string)
{
    buffer_append_string_n(b, string, strlen(string));
}

void buffer_append_string_n(buffer *b, const char *string, size_t length)
{
    buffer_prepare(b, length + 1);

    memcpy(b->data + b->used, string, length);
    b->used += length;
    b->data[b->used] = '\0';
}
