/* HAND-WRITTEN STUB for syntax checking only. NOT QNX SDK content. Signatures follow
   the public QNX 8.0 library reference; values are placeholders. */
#pragma once
#include <stdint.h>
#include <sys/types.h>
#ifndef EOK
#define EOK 0
#endif
typedef int64_t rcvid_t;
struct _pulse { uint16_t type; uint16_t subtype; int8_t code; uint8_t zero[3]; union { int sival_int; void* sival_ptr; } value; int scoid; };
struct _msg_info;
#define _PULSE_CODE_DISCONNECT (-33)
extern "C" {
int ChannelCreate(unsigned flags);
int ConnectAttach(uint32_t reserved, pid_t pid, int chid, unsigned index, int flags);
int ConnectDetach(int coid);
long MsgSend(int coid, const void* smsg, size_t sbytes, void* rmsg, size_t rbytes);
rcvid_t MsgReceive(int chid, void* msg, size_t bytes, struct _msg_info* info);
int MsgReply(rcvid_t rcvid, long status, const void* msg, size_t bytes);
int MsgError(rcvid_t rcvid, int error);
}
