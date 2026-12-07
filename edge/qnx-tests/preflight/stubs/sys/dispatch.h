/* HAND-WRITTEN STUB for syntax checking only. NOT QNX SDK content. */
#pragma once
#include <sys/neutrino.h>
typedef struct _dispatch dispatch_t;
typedef struct _name_attach { dispatch_t* dpp; int chid; int mntid; int zero[2]; } name_attach_t;
extern "C" {
name_attach_t* name_attach(dispatch_t* dpp, const char* path, unsigned flags);
int name_detach(name_attach_t* attach, unsigned flags);
int name_open(const char* name, int flags);
int name_close(int coid);
}
