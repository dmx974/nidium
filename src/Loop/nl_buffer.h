/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_BUFFER_H_
#define __NL_BUFFER_H_

#include <stdlib.h>
#include <sys/types.h>
#include <stdint.h>

typedef struct {
    unsigned char *data;

    size_t size;
    size_t used;

    uint32_t pos;
} buffer;


#ifdef __cplusplus
extern "C" {
#endif

void buffer_init(buffer *b);
buffer *buffer_new(size_t size);

void buffer_delete(buffer *b);
void buffer_destroy(buffer *b);
void buffer_prepare(buffer *b, size_t size);
void buffer_append_data(buffer *b, const unsigned char *data, size_t size);
void buffer_append_char(buffer *b, const unsigned char data);
void buffer_append_string(buffer *b, const char *string);
void buffer_append_string_n(buffer *b, const char *string, size_t length);

#ifdef __cplusplus
}
#endif

#endif

