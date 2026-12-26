#ifndef Task_h
#define Task_h
class Task {
    public:
    virtual ~Task() {}
    // Asked over and over until it's true, then the task is started
    virtual bool canStart() { return true; }
    virtual void startRunning() = 0;
    virtual bool isDone() = 0;
    virtual const char* name() = 0;
};
#endif
