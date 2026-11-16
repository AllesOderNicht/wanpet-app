#import <Foundation/Foundation.h>
#import "../WanpetMobile/WanpetChatStream.h"

static void check(BOOL value, NSString *message) { if(!value){fprintf(stderr,"FAIL: %s\n",message.UTF8String);exit(1);} }

@interface WPStreamFixtureProtocol : NSURLProtocol
@end
@implementation WPStreamFixtureProtocol
+ (BOOL)canInitWithRequest:(NSURLRequest *)request { return [request.URL.host isEqualToString:@"fixture.test"]; }
+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request { return request; }
- (void)startLoading {
  check([[self.request valueForHTTPHeaderField:@"X-Wanpet-Chat-Faces"] isEqualToString:@"2"],@"chat face capability missing");
  NSString *path=self.request.URL.path;
  if([path isEqualToString:@"/headers"])return;
  NSInteger status=[path hasPrefix:@"/status/"]?path.lastPathComponent.integerValue:200;
  NSDictionary *headers=@{@"Content-Type":[path isEqualToString:@"/mime"]?@"application/json":@"text/event-stream; charset=utf-8",@"Retry-After":@"8"};
  NSHTTPURLResponse *response=[[NSHTTPURLResponse alloc] initWithURL:self.request.URL statusCode:status HTTPVersion:@"HTTP/1.1" headerFields:headers];
  [self.client URLProtocol:self didReceiveResponse:response cacheStoragePolicy:NSURLCacheStorageNotAllowed];
  if(status!=200||[path isEqualToString:@"/idle"]||[path isEqualToString:@"/mime"])return;
  if([path isEqualToString:@"/invalid"]){unsigned char invalid[]={255,10};[self.client URLProtocol:self didLoadData:[NSData dataWithBytes:invalid length:2]];return;}
  NSData *data=[@"\uFEFFid: 1\r\ndata: 猫🐈\r\n\r\n" dataUsingEncoding:NSUTF8StringEncoding];
  const unsigned char *bytes=(const unsigned char *)data.bytes;
  for(NSUInteger i=0;i<data.length;i++)[self.client URLProtocol:self didLoadData:[NSData dataWithBytes:bytes+i length:1]];
  if([path isEqualToString:@"/eof"]){[self.client URLProtocol:self didLoadData:[@"data: incomplete" dataUsingEncoding:NSUTF8StringEncoding]];[self.client URLProtocolDidFinishLoading:self];}
}
- (void)stopLoading {}
@end

@interface WPStreamHarness : NSObject
@property(nonatomic,strong) WPChatStream *stream;
@property(nonatomic,strong) NSMutableArray<NSDictionary *> *events;
@property(nonatomic,strong) NSMutableArray<NSDictionary *> *diagnostics;
@property(nonatomic,strong) dispatch_semaphore_t ready;
@property(nonatomic,strong) dispatch_queue_t serial;
- (instancetype)init:(NSString *)path header:(NSTimeInterval)header idle:(NSTimeInterval)idle;
- (NSDictionary *)next:(NSTimeInterval)seconds;
- (void)stop;
@end
@implementation WPStreamHarness
- (instancetype)init:(NSString *)path header:(NSTimeInterval)header idle:(NSTimeInterval)idle {
  if((self=[super init])){
    self.events=[NSMutableArray new];self.diagnostics=[NSMutableArray new];self.ready=dispatch_semaphore_create(0);self.serial=dispatch_queue_create("wanpet.stream.test",DISPATCH_QUEUE_SERIAL);
    NSOperationQueue *queue=[NSOperationQueue new];queue.maxConcurrentOperationCount=1;queue.underlyingQueue=self.serial;
    NSURLSessionConfiguration *config=NSURLSessionConfiguration.ephemeralSessionConfiguration;config.protocolClasses=@[WPStreamFixtureProtocol.class];config.URLCache=nil;config.HTTPShouldSetCookies=NO;
    NSMutableURLRequest *request=[NSMutableURLRequest requestWithURL:[NSURL URLWithString:[@"https://fixture.test" stringByAppendingString:path]]];
    request.allHTTPHeaderFields=@{@"Authorization":@"Bearer test-only",@"Accept":@"text/event-stream",@"Last-Event-ID":@"42"};
    __weak WPStreamHarness *weakSelf=self;
    self.stream=[[WPChatStream alloc] initWithId:@"connection-00000001" trace:WPChatStreamTrace(@"12345678-1234-4234-8234-123456789abc") request:request configuration:config queue:queue headerTimeout:header idleTimeout:idle diagnostic:^(NSDictionary *metadata){WPStreamHarness *s=weakSelf;if(s)@synchronized(s.diagnostics){[s.diagnostics addObject:metadata];}} emit:^(NSDictionary *event){WPStreamHarness *s=weakSelf;if(s){@synchronized(s.events){[s.events addObject:event];}dispatch_semaphore_signal(s.ready);}} complete:^{}];
    dispatch_sync(self.serial,^{[self.stream start];});
  }
  return self;
}
- (NSDictionary *)next:(NSTimeInterval)seconds {
  if(dispatch_semaphore_wait(self.ready,dispatch_time(DISPATCH_TIME_NOW,(int64_t)(seconds*NSEC_PER_SEC))))return nil;
  @synchronized(self.events){NSDictionary *event=self.events.firstObject;[self.events removeObjectAtIndex:0];return event;}
}
- (void)stop { dispatch_sync(self.serial,^{[self.stream close:@"cancelled"];}); }
@end

static void testLines(void) {
  NSData *data=[@"\uFEFFid: 1\r\ndata: 猫🐈\rdata: second\n\r\npartial" dataUsingEncoding:NSUTF8StringEncoding];
  NSArray *expected=@[@"\uFEFFid: 1",@"data: 猫🐈",@"data: second",@""];
  for(NSUInteger split=0;split<=data.length;split++){
    WPSSELines *parser=[WPSSELines new];NSMutableArray *actual=[NSMutableArray new];
    void (^line)(NSString *)=^(NSString *value){[actual addObject:value];};
    check([parser feed:[data subdataWithRange:NSMakeRange(0,split)] line:line error:nil],@"first chunk");
    check([parser feed:[data subdataWithRange:NSMakeRange(split,data.length-split)] line:line error:nil],@"second chunk");
    check([actual isEqual:expected],[NSString stringWithFormat:@"UTF8/CRLF split %lu actual %@",(unsigned long)split,actual]);
  }
  WPSSELines *bytes=[WPSSELines new];NSMutableArray *actual=[NSMutableArray new];
  for(NSUInteger i=0;i<data.length;i++)check([bytes feed:[data subdataWithRange:NSMakeRange(i,1)] line:^(NSString *line){[actual addObject:line];} error:nil],@"byte chunk");
  check([actual isEqual:expected],@"single byte chunks");
  unsigned char invalid[]={255,10};check(![[WPSSELines new] feed:[NSData dataWithBytes:invalid length:2] line:^(NSString *line){} error:nil],@"reject malformed UTF8");
  NSMutableData *oversized=[NSMutableData dataWithLength:128*1024+1];memset(oversized.mutableBytes,'x',oversized.length);
  check(![[WPSSELines new] feed:oversized line:^(NSString *line){} error:nil],@"bound incomplete line");
  WPSSELines *exact=[WPSSELines new];__block NSUInteger exactLength=0;
  check([exact feed:[oversized subdataWithRange:NSMakeRange(0,128*1024)] line:^(NSString *line){} error:nil],@"allow exact line limit");
  check([exact feed:[@"\n" dataUsingEncoding:NSUTF8StringEncoding] line:^(NSString *line){exactLength=line.length;} error:nil]&&exactLength==128*1024,@"decode exact line limit");
}

static NSError *persistTiming(WPChatTimingLog *log, NSDictionary *metadata) {
  dispatch_semaphore_t done=dispatch_semaphore_create(0);__block NSError *result=nil;
  [log record:metadata completion:^(NSError *error){result=error;dispatch_semaphore_signal(done);}];
  check(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC))==0,@"timing write completes");return result;
}
static void testTimingLog(void) {
  NSURL *directory=[[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES] URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
  NSURL *url=[[directory URLByAppendingPathComponent:@"cache" isDirectory:YES] URLByAppendingPathComponent:@"wanpet-chat-stream.jsonl"];
  NSDictionary *metadata=@{@"stage":@"ui_commit",@"trace":@"232a373eb43a",@"timestampMs":@1234,@"elapsedMs":@56,@"chars":@10};
  NSMutableArray *emitted=[NSMutableArray new];WPChatTimingLog *log=[[WPChatTimingLog alloc] initWithURL:url emit:^(NSString *json){[emitted addObject:json];}];
  NSArray *invalid=@[@{},@{@"stage":@"ui_commit"},@{@"stage":@"arbitrary text",@"timestampMs":@1},@{@"stage":NSNull.null,@"timestampMs":@1},
    @{@"stage":@"ui_commit",@"timestampMs":@YES},@{@"stage":@"ui_commit",@"timestampMs":@(-1)},
    @{@"stage":@"ui_commit",@"timestampMs":@(NAN)},@{@"stage":@"ui_commit",@"timestampMs":@(INFINITY)},
    @{@"stage":@"ui_commit",@"timestampMs":@1,@"trace":@"12345678-1234-4234-8234-123456789abc"},
    @{@"stage":@"ui_commit",@"timestampMs":@1,@"trace":@"ABCDEF123456"},
    @{@"stage":@"ui_commit",@"timestampMs":@1,@"trace":NSNull.null},
    @{@"stage":@"ui_commit",@"timestampMs":@1,@"chars":@"12"}];
  for(NSDictionary *value in invalid)check(persistTiming(log,value).code==1,@"reject invalid timing metadata");
  for(NSString *key in @[@"text",@"token",@"accountId",@"turnId",@"connectionId",@"url"]){
    NSMutableDictionary *value=[metadata mutableCopy];value[key]=@"private";check(persistTiming(log,value).code==1,@"reject non-whitelisted timing keys");
  }
  check(![NSFileManager.defaultManager fileExistsAtPath:url.path]&&emitted.count==0,@"rejected diagnostics never reach disk or console");
  check(!persistTiming(log,metadata),@"write valid JS diagnostic");
  NSString *contents=[NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:nil];
  check([contents isEqual:[emitted.firstObject stringByAppendingString:@"\n"]],@"file and OS sink use the same sanitized JSON");
  NSDictionary *parsed=[NSJSONSerialization JSONObjectWithData:[contents dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  check([parsed isEqual:metadata],@"persist original JS wallclock and numeric metadata");
  check(!persistTiming(log,@{@"stage":@"post_accepted",@"timestampMs":@0,@"elapsedMs":@0}),@"allow pre-stream diagnostic without trace");
  [[NSMutableData dataWithLength:256*1024] writeToURL:url atomically:NO];
  check(!persistTiming(log,metadata),@"rotate full file");
  contents=[NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:nil];
  check([contents isEqual:[emitted.lastObject stringByAppendingString:@"\n"]],@"truncate rotation starts at offset zero");
  WPChatTimingLog *reloaded=[[WPChatTimingLog alloc] initWithURL:url emit:^(NSString *json){}];
  dispatch_semaphore_t writes=dispatch_semaphore_create(0);__block BOOL failed=NO;
  for(NSUInteger i=0;i<200;i++){
    NSMutableDictionary *value=[metadata mutableCopy];value[@"cursor"]=@(i);
    [(i%2?log:reloaded) record:value completion:^(NSError *error){if(error)failed=YES;dispatch_semaphore_signal(writes);}];
  }
  for(NSUInteger i=0;i<200;i++)check(dispatch_semaphore_wait(writes,dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC))==0,@"serial timing writers complete");
  check(!failed,@"no writer error");
  NSData *all=[NSData dataWithContentsOfURL:url];check(all.length<=256*1024,@"timing cache bounded at 256 KiB");
  NSArray *lines=[[[NSString alloc] initWithData:all encoding:NSUTF8StringEncoding] componentsSeparatedByString:@"\n"];
  check(lines.count==202,@"module reloads share serialized append queue");
  for(NSUInteger i=0;i<200;i++){
    NSDictionary *value=[NSJSONSerialization JSONObjectWithData:[lines[i+1] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    check([value[@"cursor"] unsignedIntegerValue]==i,@"diagnostic append order remains intact");
  }
  NSURL *blocked=[directory URLByAppendingPathComponent:@"blocked"];[@"not a directory" writeToURL:blocked atomically:YES encoding:NSUTF8StringEncoding error:nil];
  WPChatTimingLog *broken=[[WPChatTimingLog alloc] initWithURL:[blocked URLByAppendingPathComponent:@"wanpet-chat-stream.jsonl"] emit:^(NSString *json){}];
  check(persistTiming(broken,metadata)!=nil,@"storage errors remain observable");
  [NSFileManager.defaultManager removeItemAtURL:directory error:nil];
}

int main(void) { @autoreleasepool {
  testLines();
  testTimingLog();
  check([WPChatStreamTrace(@"12345678-1234-4234-8234-123456789abc") isEqual:@"232a373eb43a"],@"shared SHA256 trace vector");
  WPStreamHarness *live=[[WPStreamHarness alloc] init:@"/live" header:2 idle:2];
  check([[live next:3][@"type"] isEqual:@"open"],@"open before EOF");
  NSMutableArray *lines=[NSMutableArray new];NSUInteger seq=1;
  while(lines.count<3){NSDictionary *event=[live next:3];check([event[@"type"] isEqual:@"lines"],@"lines before EOF");check([event[@"seq"] unsignedIntegerValue]==++seq,@"ordered sequence");check([event[@"receivedAtMs"] isKindOfClass:NSNumber.class],@"native receive wallclock accompanies each line batch");[lines addObjectsFromArray:event[@"lines"]];}
  check([lines isEqual:@[@"\uFEFFid: 1",@"data: 猫🐈",@""]],@"streamed UTF8 lines");
  [live stop];check([[live next:1][@"reason"] isEqual:@"cancelled"],@"cancel stream");[live stop];check(![live next:.1],@"one terminal event");
  @synchronized(live.diagnostics){
    check([[live.diagnostics valueForKey:@"stage"] isEqual:@[@"native_start",@"first_receive",@"first_emit",@"native_end"]],@"one first receive and emit diagnostic per connection");
    NSSet *keys=[NSSet setWithArray:@[@"stage",@"trace",@"timestampMs",@"bytes",@"elapsedMs"]];
    for(NSDictionary *metadata in live.diagnostics){
      check([[NSSet setWithArray:metadata.allKeys] isEqual:keys],@"diagnostic keys allowlist");check([metadata[@"trace"] isEqual:@"232a373eb43a"],@"hashed trace only");
      NSString *json=[[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:metadata options:0 error:nil] encoding:NSUTF8StringEncoding];
      check(![json containsString:@"12345678-1234-4234-8234-123456789abc"]&&![json containsString:@"猫"]&&![json containsString:@"test-only"]&&![json containsString:@"connection-00000001"],@"diagnostics exclude identifiers credentials and payload");
      check([metadata[@"timestampMs"] doubleValue]>1700000000000&&[metadata[@"elapsedMs"] doubleValue]>=0,@"wallclock and monotonic elapsed metadata");
    }
  }
  for(NSString *path in @[@"/headers",@"/idle",@"/invalid",@"/mime",@"/status/401",@"/status/404",@"/status/429",@"/status/503",@"/status/302"]){
    NSString *expected=[path isEqual:@"/headers"]?@"SSE_HEADER_TIMEOUT":[path isEqual:@"/idle"]?@"SSE_IDLE_TIMEOUT":[path hasSuffix:@"401"]?@"UNAUTHENTICATED":[path hasSuffix:@"404"]?@"CHAT_NOT_FOUND":[path hasSuffix:@"429"]?@"RATE_LIMITED":[path hasSuffix:@"503"]?@"SERVER_ERROR":@"SSE_PROTOCOL_ERROR";
    WPStreamHarness *h=[[WPStreamHarness alloc] init:path header:[path isEqual:@"/headers"]?.05:2 idle:.05];
    NSDictionary *event=[h next:3];if([event[@"type"] isEqual:@"open"])event=[h next:3];
    check([event[@"type"] isEqual:@"error"]&&[event[@"code"] isEqual:expected],[NSString stringWithFormat:@"error %@",path]);
    [h stop];check(![h next:.1],@"no closed after error");
  }
  WPStreamHarness *eof=[[WPStreamHarness alloc] init:@"/eof" header:2 idle:2];
  check([[eof next:3][@"type"] isEqual:@"open"],@"EOF stream opens");
  NSMutableArray *completeLines=[NSMutableArray new];
  while(YES){NSDictionary *event=[eof next:3];check(event!=nil,@"EOF completes");if([event[@"type"] isEqual:@"closed"]){check([event[@"reason"] isEqual:@"eof"],@"normal EOF");break;}check([event[@"type"] isEqual:@"lines"],@"EOF only complete lines");[completeLines addObjectsFromArray:event[@"lines"]];}
  check([completeLines isEqual:@[@"\uFEFFid: 1",@"data: 猫🐈",@""]],@"discard trailing incomplete line");
  puts("PASS: iOS SSE framing, streaming before EOF, cancellation, status, header/idle timeout, and incomplete EOF");
} return 0; }
